import { randomUUID } from "node:crypto";
import { writePlannedSessions } from "@/lib/integrations";
import { runExtractor, type Extraction } from "@/lib/agent/extractor";
import { runReviewer } from "@/lib/agent/reviewer";
import type { Db } from "@/lib/db";
import { listContextMemories } from "@/lib/memory";
import type { PlannerResult, RunContext, SchedulerUser } from "@/lib/scheduler/contracts";
import { createEmailTodos } from "@/lib/todos/email";
import { applyRules, applyExtraction, buildExtractorContext, fallbackClassify, selectForExtraction } from "@/lib/triage";
import { questionDates } from "@/lib/triage/dates";
import { QUESTION_KINDS, createQuestion, itemHash, settledAnswer } from "@/lib/triage/questions";
import { applyPlacement } from "./apply";
import { changeHash, loadPeriods, loadSettings, sourceHash } from "./context";
import { buildPlanFrame } from "./inputs";
import { fillGaps, place, validate, type PlaceInput, type SessionCategory, type Violation } from "./place";
import { buildNextWeek, weekInfo } from "./weekly";

type State = { snapshot: string; last_weekly_week: string | null };
export type PlanOptions = { /** Local dates "YYYY-MM-DD": replan (write) only these days, e.g. after a question is answered. */ days?: string[] };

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
async function extract(db: Db, uid: string, now: Date): Promise<{ warning: string | null; agent: "ok" | "fallback" }> {
  applyRules(db, uid, selectForExtraction(db, uid));
  const ectx = buildExtractorContext(db, uid, now.toISOString());
  const r = await runExtractor({ now: now.toISOString(), ...ectx });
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
  const ex = await extract(db, uid, now);
  if (ex.warning) warnings.push(ex.warning);

  const frame = buildPlanFrame(db, uid, { now, boundaries, windowEnd: w.planEnd, frozenIds: copied, days });
  const { result, errors, notes, widened } = placeAndValidate(frame.input);
  if (errors.length) {
    if (weeklyDue) undoWeekly(db, uid, copied, lastWeek);
    // Nothing was written and no state is saved, so the next run looks again (and answered-question replans are kept).
    return {
      status: "error",
      summary: { error: `plan failed validation; nothing new was written: ${errors.slice(0, 6).map((v) => v.text).join("; ").slice(0, 300)}`, mode },
    };
  }
  warnings.push(...notes.map((v) => v.text));
  if (widened.length) warnings.push(`a fixed commitment fills the usual window, so ${widened.join(", ")} may run later than usual`);
  let added = 0;
  let removed = 0;
  let review: "ok" | "failed" | "skipped" = "skipped";
  warnings.push(...result.warnings.map((x) => x.text));
  openOverflowQuestions(db, uid, result, now.getTime());
  const rv = await runReviewer({
    now: now.toISOString(), timezone: tz, window: frame.input.window, blocks: result.blocks, warnings: result.warnings,
    at_risk: result.atRisk, periods: db.prepare(`SELECT kind, title, "start", "end" FROM academic_periods WHERE user_id = ? ORDER BY "start"`).all(uid),
    profile: frame.input.profile, memories: listContextMemories(db, uid),
  });
  if (rv.ok) {
    review = "ok";
    for (const x of rv.data.warnings) warnings.push(x.date ? `${x.date}: ${x.text}` : x.text);
    for (const q of rv.data.questions) createQuestion(db, uid, { kind: QUESTION_KINDS.find((k) => k === q.kind) ?? "other", refType: q.ref_type, refId: q.ref_id, affectedDates: questionDates(db, uid, q.ref_type, q.ref_id), prompt: q.prompt }, now.getTime());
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
          return { category: (s.category ?? "task") as SessionCategory, title: s.title, start: s.start, end: s.end, ref: s.todo_id ?? `session:${s.id}`, ...(credits ? { credits } : {}) };
        }),
      ],
    });
    if (!re.errors.length) finalBlocks = re.result.blocks;
    else warnings.push("re-placing around sessions you edited failed validation; kept the original plan");
  }
  const applied = applyPlacement(db, uid, { ...frame, blocks: finalBlocks, now, tz, days });
  ({ added, removed } = applied);
  warnings.push(...applied.warnings);

  const written = await writeSessions(user, ctx, frame.input.window.start, frame.input.window.end);
  if (written) warnings.push(written);

  const stale = sourceHash(db, uid) !== sourceAtStart; // synced data arrived mid-run: make the next run look again
  // An explicit days replan only replanned those days: unless nothing but answers changed, leave the snapshot so events synced on other days are still planned.
  const baseNow = changeHash(db, uid, false, w.planEnd);
  if (opts.days && !stale && prevBase !== baseNow) {
    db.prepare("UPDATE planner_state SET last_run_at = ? WHERE user_id = ?").run(now.toISOString(), uid);
  } else {
    saveState(db, uid, now, stale ? "stale-during-run" : changeHash(db, uid, true, w.planEnd), stale ? "stale-during-run" : baseNow, weeklyDue ? w.targetMonday : null);
  }
  return {
    status: "ok",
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
  return { result, errors, notes, widened: [...widened], input: cur };
}

/** Deadlines at risk and soft commitments that need an answer become questions (D10); ask events already have one. */
function openOverflowQuestions(db: Db, uid: string, r: ReturnType<typeof place>, nowMs = Date.now()) {
  for (const a of r.atRisk) {
    if (settledAnswer(db, uid, "overflow", "task", a.ref)) continue;
    createQuestion(db, uid, { kind: "overflow", refType: "task", refId: a.ref, affectedDates: questionDates(db, uid, "task", a.ref), itemHash: itemHash(db, uid, "task", a.ref), prompt: `This may not fit before its deadline (${a.deadline.slice(0, 10)}). What can move or be dropped?` }, nowMs);
  }
  const asks = new Set(
    (db.prepare("SELECT event_id FROM event_triage WHERE user_id = ? AND class = 'ask'").all(uid) as { event_id: string }[]).map((x) => x.event_id),
  );
  for (const ref of r.softNeedsAnswer) {
    if (!asks.has(ref) && !settledAnswer(db, uid, "overflow", "event", ref)) createQuestion(db, uid, { kind: "overflow", refType: "event", refId: ref, affectedDates: questionDates(db, uid, "event", ref), itemHash: itemHash(db, uid, "event", ref), prompt: "Your week is full. Can this optional commitment be skipped?" }, nowMs);
  }
}

async function writeSessions(user: SchedulerUser, ctx: RunContext, from: string, to: string): Promise<string | null> {
  // Events (fixed and soft) are already on the calendar; only planner-made blocks are pushed.
  const rows = ctx.db
    .prepare(
      `SELECT id, title, "start", "end" FROM planned_sessions
       WHERE user_id = ? AND status != 'skipped' AND "end" > ? AND "start" < ?
         AND (category IS NULL OR category IN ('task','project')) ORDER BY "start", id`,
    )
    .all(user.id, from, to) as { id: string; title: string; start: string; end: string }[];
  try {
    const res = (await writePlannedSessions(user, rows, ctx)) as { errors?: unknown } | undefined;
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
