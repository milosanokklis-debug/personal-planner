import { PUSH_SQL } from "@/lib/integrations/google/planner-calendar";
import { randomUUID } from "node:crypto";
import { writePlannedSessions, type WriteResult } from "@/lib/integrations";
import { runExtractor, type Extraction, type StageModel } from "@/lib/agent/extractor";
import type { Usage } from "@/lib/agent/cli";
import { runReviewer } from "@/lib/agent/reviewer";
import type { Db } from "@/lib/db";
import { listContextMemories } from "@/lib/memory";
import type { PlannerResult, RunContext, SchedulerUser } from "@/lib/scheduler/contracts";
import { createEmailTodos } from "@/lib/todos/email";
import { applyRules, applyExtraction, buildExtractorContext, fallbackClassify, selectForExtraction } from "@/lib/triage";
import { clearStaleNotes, upsertNote } from "./notes";
import { type ConflictRun, decide, hideConflictingEvents, newConflictRun, clean } from "./conflicts";
import { applyPlacement } from "./apply";
import { wizardScope } from "@/lib/wizard/gate";
import { changeHash, loadPeriods, loadSettings, sourceHash } from "./context";
import { buildPlanFrame } from "./inputs";
import { placementConfig } from "./place/config";
import { fillGaps, place, validate, type PlacementConfig, type PlaceInput, type SessionCategory, type Violation } from "./place";
import { buildNextWeek, weekInfo } from "./weekly";

type State = { snapshot: string; last_weekly_week: string | null };
type Stage = { enabled: boolean; model?: StageModel };
export type PlanOptions = {
  /** Local dates "YYYY-MM-DD": replan (write) only these days, e.g. after a question is answered. */ days?: string[];
  /** Plan without writing sessions; the placed rows come back as `planned`. */ dryRun?: boolean;
  stages?: { extractor?: Partial<Stage>; reviewer?: Partial<Stage>; conflict?: Partial<Stage> };
  placement?: Partial<PlacementConfig>;
  limits?: { events?: number; emails?: number };
  onUsage?: (stage: "extractor" | "reviewer" | "conflict", usage: Usage) => void;
};

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MAX_WARNINGS = 30;

const lastRunAt = (db: Db, uid: string) =>
  (db.prepare("SELECT last_run_at FROM planner_state WHERE user_id = ?").get(uid) as { last_run_at: string | null } | undefined)?.last_run_at ?? null;

/** Affected dates of questions answered since the last run, or undefined when there are none. */
function answeredDates(db: Db, uid: string, since: string | null): string[] | undefined {
  if (!since) return undefined;
  const rows = db.prepare("SELECT affected_dates FROM questions WHERE user_id = ? AND status = 'answered' AND answered_at > ?").all(uid, since) as { affected_dates: string | null }[];
  const out = new Set<string>();
  for (const r of rows) {
    try {
      for (const d of JSON.parse(r.affected_dates ?? "[]") as unknown[]) if (typeof d === "string") out.add(d);
    } catch {
      /* ignore unparsable dates */
    }
  }
  return out.size ? [...out] : undefined;
}

/** A blocked run must not keep the weekly copy: delete the copied sessions and restore last_weekly_week. */
function undoWeekly(db: Db, uid: string, ids: Set<string>, lastWeek: string | null) {
  db.transaction(() => {
    for (const id of ids) db.prepare("DELETE FROM planned_sessions WHERE id = ? AND user_id = ?").run(id, uid);
    db.prepare("UPDATE planner_state SET last_weekly_week = ? WHERE user_id = ?").run(lastWeek, uid);
  })();
}

function saveState(db: Db, userId: string, now: Date, hash: string, base: string, week: string | null) {
  db.prepare(
    `INSERT INTO planner_state(id,user_id,snapshot,last_run_at,last_weekly_week) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET snapshot = excluded.snapshot, last_run_at = excluded.last_run_at,
       last_weekly_week = COALESCE(excluded.last_weekly_week, planner_state.last_weekly_week),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(randomUUID(), userId, JSON.stringify({ hash, base }), now.toISOString(), week);
}

/** Canvas assignments without a to-do become tasks in the rule-based fallback (D6). */
function canvasTasks(events: { id: string; title: string | null; end: string }[]): Extraction["tasks"] {
  return events.map((e) => ({
    source: "canvas" as const, ref: e.id, title: e.title ?? "Assignment", due_at: e.end, estimate_min: 60, priority: 1,
    area: "school", explainer: null, link: null,
  }));
}

function markJudged(db: Db, uid: string, emails: { id?: unknown }[]) {
  const mark = db.prepare("UPDATE email_items SET judged_at = ? WHERE id = ? AND user_id = ?");
  const at = new Date().toISOString();
  db.transaction(() => { for (const e of emails) mark.run(at, String(e.id), uid); })();
}

/** Extract: rules first, then the extractor agent; on failure the rule-based fallback. Returns the warning, if any. */
async function extract(db: Db, uid: string, now: Date, opts: PlanOptions): Promise<{ warning: string | null; agent: "ok" | "fallback" }> {
  applyRules(db, uid, selectForExtraction(db, uid));
  const ectx = buildExtractorContext(db, uid, now.toISOString());
  const st = opts.stages?.extractor;
  const r = st?.enabled === false
    ? ({ ok: false, error: "disabled", usage: undefined } as const)
    : await runExtractor({ now: now.toISOString(), ...ectx }, { model: st?.model, limits: opts.limits });
  if (r.usage) opts.onUsage?.("extractor", r.usage);
  if (r.ok) {
    applyExtraction(db, uid, r.data, ectx.events, now);
    createEmailTodos(db, uid, r.data.tasks);
    markJudged(db, uid, ectx.emails);
    return { warning: null, agent: "ok" };
  }
  fallbackClassify(db, uid, ectx.events, now);
  createEmailTodos(db, uid);
  createEmailTodos(db, uid, canvasTasks(ectx.assignments));
  markJudged(db, uid, ectx.emails);
  return { warning: `extractor unavailable (${r.error.slice(0, 120)}); used rule-based classification`, agent: "fallback" };
}

async function plan(user: SchedulerUser, ctx: RunContext, opts: PlanOptions): Promise<PlannerResult> {
  const { db, now } = ctx;
  const uid = user.id;
  const boundaries = loadSettings(db, uid);
  const tz = boundaries.tz;
  const state = db.prepare("SELECT snapshot, last_weekly_week FROM planner_state WHERE user_id = ?").get(uid) as State | undefined;
  let prevHash: string | null = null;
  let prevBase: string | null = null;
  try {
    const snap = JSON.parse(state?.snapshot ?? "{}") as { hash?: string; base?: string };
    prevHash = snap.hash ?? null;
    prevBase = snap.base ?? null;
  } catch {
    /* no previous snapshot */
  }
  const w = weekInfo(now, tz);
  const lastWeek = state?.last_weekly_week ?? null;
  // A never-built user is only due at the weekly moment (Monday or after Sunday 18:00), not on any mid-week first run.
  const weeklyDue = !opts.days && (lastWeek === null ? !w.catchUp || w.isMonday : lastWeek < w.targetMonday);
  // Only triage answers changed since the last run: re-place just the dates of the questions answered meanwhile (D11).
  const days =
    opts.days ?? (!weeklyDue && prevBase !== null && prevBase === changeHash(db, uid, false, w.planEnd) ? answeredDates(db, uid, lastRunAt(db, uid)) : undefined);
  const replan = !!days;
  if (!replan && !weeklyDue && prevHash !== null && prevHash === changeHash(db, uid, true, w.planEnd)) {
    return { status: "skipped", summary: { reason: "no changes" } };
  }

  const warnings: string[] = [];
  let mode: "patch" | "weekly" | "replan" = replan ? "replan" : "patch";
  let copied = new Set<string>();
  if (weeklyDue) {
    mode = "weekly";
    const b = buildNextWeek(db, uid, now, w, tz, loadPeriods(db, uid));
    warnings.push(...b.warnings);
    copied = new Set(b.ids);
  }

  const sourceAtStart = sourceHash(db, uid);
  const ex = await extract(db, uid, now, opts);
  if (ex.warning) warnings.push(ex.warning);

  const cs = opts.stages?.conflict;
  const run = newConflictRun({ enabled: cs?.enabled, model: cs?.model, onUsage: (u) => opts.onUsage?.("conflict", u) });
  const hidden = await hideConflictingEvents(db, uid, now, w.planEnd, run);
  const frame = buildPlanFrame(db, uid, { now, boundaries, windowEnd: w.planEnd, frozenIds: copied, days, hiddenEventIds: hidden, placement: opts.placement });
  const { pv, dropped } = await chooseDrops(db, uid, now, frame.input, run);
  const { result, errors, notes, widened } = pv;
  // Lab seam: the final inputs and every violation, for scoring dry runs.
  const lab = () => {
    const i = pv.input;
    return {
      validation: pv.all,
      inputs: {
        window: i.window, tz: i.tz,
        frozen: i.frozen.map(({ ref, title, start, end, category }) => ({ ref, title, start, end, category })),
        fixed: i.fixed.map(({ ref, title, start, end }) => ({ ref, title, start, end })),
        routines: i.routines.map(({ ref, kind, windowStart, windowEnd, minMin }) => ({ ref, kind, windowStart, windowEnd, minMin })),
        tasks: i.tasks.map(({ ref, title, deadline, estimateMin }) => ({ ref, title, due: deadline, estimateMin })),
        freeFloorMin: i.profile.freeFloorMin ?? placementConfig(i.config).floorMin,
        chunk: { minMin: placementConfig(i.config).chunkMin, maxMin: placementConfig(i.config).mergedMaxMin },
      },
    };
  };
  if (errors.length) {
    if (weeklyDue) undoWeekly(db, uid, copied, lastWeek);
    // Not saved: the plan (no sessions written) and planner_state, so the next run looks again. The weekly copy is undone above.
    // Already saved before this point and kept: extraction results, conflict notes and decisions (hideConflictingEvents, in one
    // transaction), and overflow decisions (chooseDrops saves each as it is made).
    return {
      status: "error",
      ...(opts.dryRun ? lab() : {}),
      summary: { error: `plan failed validation; no plan was written: ${errors.slice(0, 6).map((v) => v.text).join("; ").slice(0, 300)}`, mode },
    };
  }
  warnings.push(...notes.map((v) => v.text));
  if (widened.length) warnings.push(`a fixed commitment fills the usual window, so ${widened.join(", ")} may run later than usual`);
  let added = 0;
  let removed = 0;
  let review: "ok" | "failed" | "skipped" = "skipped";
  warnings.push(...result.warnings.map((x) => x.text));
  noteOverflow(db, uid, result, dropped, replan);
  const rs = opts.stages?.reviewer;
  const rv = rs?.enabled === false ? null : await runReviewer({
    now: now.toISOString(), timezone: tz, window: frame.input.window, blocks: result.blocks, warnings: result.warnings,
    at_risk: result.atRisk, periods: db.prepare(`SELECT kind, title, "start", "end" FROM academic_periods WHERE user_id = ? ORDER BY "start"`).all(uid),
    profile: frame.input.profile, memories: listContextMemories(db, uid),
  }, { model: rs?.model });
  if (rv?.usage) opts.onUsage?.("reviewer", rv.usage);
  if (!rv) {
    review = "skipped";
  } else if (rv.ok) {
    review = "ok";
    for (const x of rv.data.warnings) warnings.push(x.date ? `${x.date}: ${x.text}` : x.text);
  } else {
    review = "failed";
    warnings.push(`reviewer unavailable (${rv.error.slice(0, 120)}); the plan was not reviewed`);
  }
  // Replaceable sessions the user edited since the snapshot survive; replace around them as occupied time.
  const live = db.prepare("SELECT updated_at FROM planned_sessions WHERE id = ? AND user_id = ?");
  const edited = frame.replaceable.filter((s) => {
    const r = live.get(s.id, uid) as { updated_at: string } | undefined;
    return r !== undefined && r.updated_at !== s.updated_at;
  });
  let finalBlocks = result.blocks;
  if (edited.length) {
    const re = placeAndValidate({
      ...frame.input,
      frozen: [
        ...frame.input.frozen,
        ...edited.map((s) => {
          let credits: { ref: string; minutes: number }[] | undefined;
          try {
            const items = s.items ? (JSON.parse(s.items) as { ref?: string; minutes?: number }[]) : [];
            const c = items.filter((i) => typeof i.ref === "string" && typeof i.minutes === "number").map((i) => ({ ref: i.ref as string, minutes: i.minutes as number }));
            if (c.length) credits = c;
          } catch {
            /* unreadable items: credit the whole block to its first to-do */
          }
          return { category: (s.category ?? "task") as SessionCategory, title: clean(s.title), start: s.start, end: s.end, ref: s.todo_id ?? `session:${s.id}`, ...(credits ? { credits } : {}) };
        }),
      ],
    });
    if (!re.errors.length) finalBlocks = re.result.blocks;
    else warnings.push("re-placing around sessions you edited failed validation; kept the original plan");
  }
  const applied = applyPlacement(db, uid, { ...frame, blocks: finalBlocks, now, tz, days });
  ({ added, removed } = applied);
  warnings.push(...applied.warnings);

  const written = opts.dryRun ? null : await writeSessions(user, ctx, frame.input.window.start, frame.input.window.end);
  if (written) warnings.push(written);

  // Synced data arrived mid-run: make the next run look again.
  const stale = sourceHash(db, uid) !== sourceAtStart;
  // An explicit days replan only replanned those days: unless nothing but answers changed, leave the snapshot so events synced on other days are still planned.
  const baseNow = changeHash(db, uid, false, w.planEnd);
  if (opts.days && !stale && prevBase !== baseNow) {
    db.prepare("UPDATE planner_state SET last_run_at = ? WHERE user_id = ?").run(now.toISOString(), uid);
  } else {
    saveState(db, uid, now, stale ? "stale-during-run" : changeHash(db, uid, true, w.planEnd), stale ? "stale-during-run" : baseNow, weeklyDue ? w.targetMonday : null);
  }
  return {
    status: "ok",
    ...(opts.dryRun ? { planned: finalBlocks, ...lab() } : {}),
    summary: {
      mode, agent: ex.agent, ...(ex.agent === "fallback" ? { fallback: true } : {}), review, added, removed,
      warnings: warnings.slice(0, MAX_WARNINGS),
    },
  };
}

const widenEnd = (t: string) => {
  const m = Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) + 120;
  return m >= 1440 ? "23:59" : `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

const widenStart = (t: string) => {
  const m = Math.max(0, Number(t.slice(0, 2)) * 60 + Number(t.slice(3)) - 120);
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
};

/**
 * Place, widening routine windows first when a fixed commitment leaves no room in them (placement reports it as a
 * "routine-short" warning): the window's end moves back 2 h, up to twice, so the routine still happens, just later.
 * Sleep is never widened. Validation runs once, on the final placement.
 */
function placeAndValidate(input: PlaceInput) {
  const widened = new Set<string>();
  let cur = input;
  let result = place(cur);
  for (let attempt = 0; attempt < 2; attempt++) {
    const short = new Set(
      cur.routines
        .filter((r) => r.kind !== "sleep" && r.windowStart <= r.windowEnd && result.warnings.some((w) => w.code === "routine-short" && w.ref === r.ref))
        .map((r) => r.ref),
    );
    let changed = false;
    cur = {
      ...cur,
      routines: cur.routines.map((r) => {
        const end = short.has(r.ref) ? widenEnd(r.windowEnd) : r.windowEnd;
        const start = short.has(r.ref) ? widenStart(r.windowStart) : r.windowStart;
        if (end === r.windowEnd && start === r.windowStart) return r;
        changed = true;
        widened.add(r.title.toLowerCase());
        return { ...r, windowStart: start, windowEnd: end };
      }),
    };
    if (!changed) break;
    result = place(cur);
  }
  result = { ...result, blocks: [...result.blocks, ...fillGaps(cur, result.blocks)].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)) };
  const all = validate(result, cur);
  // An error among only frozen, fixed or user-made blocks is not the planner's to fix: it must not block planning.
  const blocking = (v: Violation) => v.severity === "error" && (v.code !== "overlap" || v.placed === true);
  const errors = all.filter(blocking);
  // A routine that cannot fully fit is a warning (the longest feasible part is written), as are errors that are not the planner's to fix.
  const notes = all.filter((v) => !blocking(v) && v.code !== "below-free-floor");
  return { result, errors, notes, widened: [...widened], input: cur, all };
}

/** Passive notes for an overflow decision: no question is ever created. */
function noteOverflow(db: Db, uid: string, r: ReturnType<typeof place>, dropped: string[], partial: boolean) {
  const keep = new Set<string>();
  const write = (ref: string, text: string) => { keep.add(ref); upsertNote(db, uid, ref, text, "overflow"); };
  for (const a of r.atRisk) {
    const kind = db.prepare("SELECT 1 FROM todos WHERE id = ? AND user_id = ?").get(a.ref, uid) ? "todo" : "goal";
    write(`${kind}:${a.ref}`, `Deadline at risk: may not fit before ${a.deadline.slice(0, 10)}.`);
  }
  // Soft commitments left on the plan although a deadline is at risk (dropping them would not have helped).
  if (r.atRisk.length) {
    for (const b of r.blocks) if (b.category === "soft" && b.ref && !dropped.includes(b.ref)) write(`event:${b.ref}`, "Kept: a deadline is at risk, but dropping this commitment would not help.");
  }
  for (const ref of dropped) write(`event:${ref}`, "Dropped: the week is full, so this optional commitment is left off the plan.");
  // Partial (days) replans only see part of the horizon, so their atRisk is incomplete: keep older notes.
  if (!partial) clearStaleNotes(db, uid, "overflow", keep);
}

/** The model may pick the soft commitment to drop; the pick stands only if dropping it lowers the at-risk count (and does at least as well as the rule). */
async function chooseDrops(db: Db, uid: string, now: Date, input: PlaceInput, run: ConflictRun): Promise<ReturnType<typeof chooseSoftDrops>> {
  const rule = chooseSoftDrops(input);
  const base = placeAndValidate(input).result;
  if (!base.atRisk.length) return rule;
  const placed = new Set(base.blocks.filter((b) => b.category === "soft" && b.ref).map((b) => b.ref as string));
  const without = (ref: string) => {
    const dropped = [...base.softNeedsAnswer.filter((r) => !placed.has(r)), ref];
    return { dropped, pv: placeAndValidate({ ...input, soft: input.soft.filter((s) => !dropped.includes(s.ref)) }) };
  };
  const options = input.soft.filter((s) => placed.has(s.ref)).map((s) => ({ id: `event:${s.ref}`, title: clean(s.title), start: s.start, end: s.end }));
  if (options.length < 2) return rule;
  const key = `overflow:${options.map((o) => o.id).sort().join("|")}`;
  const pick = (await decide(db, uid, now, key, "overflow", options, run, (id) => {
    const pv = without(id.slice("event:".length)).pv;
    return pv.errors.length === 0 && pv.result.atRisk.length < base.atRisk.length && pv.result.atRisk.length <= rule.pv.result.atRisk.length;
  }))?.choice;
  return pick ? without(pick.slice("event:".length)) : rule;
}

/**
 * Which soft commitments to leave off the plan (spec cut order: soft commitments, last).
 * Unplaceable ones are always dropped. Placed ones are then dropped, latest-starting first,
 * re-placing after each drop, until no deadline is at risk. If that does not lower the number
 * of at-risk deadlines, nothing placed is dropped. Otherwise the drops are pruned: each one
 * added is re-placed without it and stays off the plan only if the at-risk count still needs it.
 */
function chooseSoftDrops(input: PlaceInput): { pv: ReturnType<typeof placeAndValidate>; dropped: string[] } {
  let pv = placeAndValidate(input);
  const placed = new Set(pv.result.blocks.filter((b) => b.category === "soft" && b.ref).map((b) => b.ref as string));
  const dropped = pv.result.softNeedsAnswer.filter((ref) => !placed.has(ref));
  const start = new Map(input.soft.map((s) => [s.ref, Date.parse(s.start)]));
  const t = (r: string) => start.get(r) ?? 0;
  // Only a commitment starting before the latest at-risk deadline can free time that matters.
  const latest = Math.max(...pv.result.atRisk.map((a) => Date.parse(a.deadline)));
  const candidates = [...placed].filter((r) => t(r) < latest).sort((a, b) => t(b) - t(a) || (a < b ? -1 : a > b ? 1 : 0));
  const replace = () => placeAndValidate({ ...input, soft: input.soft.filter((s) => !dropped.includes(s.ref)) });
  if (dropped.length) pv = replace();
  const base = pv;
  const baseLen = pv.result.atRisk.length;
  const baseDropped = dropped.length;
  const added: string[] = [];
  for (const ref of candidates) {
    if (pv.result.atRisk.length === 0) break;
    dropped.push(ref);
    added.push(ref);
    pv = replace();
  }
  // Dropping everything candidate did not help: keep the plan as it was.
  if (pv.result.atRisk.length >= baseLen) {
    dropped.length = baseDropped;
    return { pv: base, dropped };
  }
  // Prune: keep only the drops the at-risk count still needs.
  for (const ref of added) {
    dropped.splice(dropped.indexOf(ref), 1);
    const next = replace();
    if (next.result.atRisk.length <= pv.result.atRisk.length) pv = next;
    else dropped.push(ref);
  }
  return { pv, dropped };
}

async function writeSessions(user: SchedulerUser, ctx: RunContext, from: string, to: string): Promise<string | null> {
  // Events (fixed and soft) are already on the calendar; only planner-made blocks and user-touched rows are pushed.
  const rows = ctx.db
    .prepare(
      `SELECT id, title, "start", "end" FROM planned_sessions
       WHERE user_id = ? AND status != 'skipped' AND "end" > ? AND "start" < ?
         AND ${PUSH_SQL} ORDER BY "start", id`,
    )
    .all(user.id, from, to) as { id: string; title: string; start: string; end: string }[];
  try {
    const res: WriteResult | undefined = await writePlannedSessions(user, rows, { db: ctx.db, sweep: { from, to } });
    console.log(
      !res
        ? "planner calendar write: no result"
        : res.status === "error"
          ? `planner calendar write: error ${String(res.error ?? "").slice(0, 300)}`
          : `planner calendar write: ${res.status} created=${res.created} updated=${res.updated} deleted=${res.deleted}`,
    );
    if (res && Array.isArray(res.errors) && res.errors.length) {
      return `writePlannedSessions reported ${res.errors.length} error(s): ${res.errors.slice(0, 3).join("; ").slice(0, 300)}`;
    }
    return null;
  } catch (e) {
    return `writePlannedSessions failed: ${msg(e).slice(0, 300)}`;
  }
}

export const runPlanner = async (user: SchedulerUser, ctx: RunContext, opts: PlanOptions = {}): Promise<PlannerResult> => {
  try {
    return await plan(user, ctx, opts);
  } catch (e) {
    return { status: "error", summary: { error: msg(e).slice(0, 300) } };
  }
};
