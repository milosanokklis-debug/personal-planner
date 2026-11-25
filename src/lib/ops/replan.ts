import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { HttpError } from "@/lib/integrations/http";
import { openPlannerCalendar, type GoogleCall } from "@/lib/integrations/google/planner-calendar";
import { addDays, localDate, zonedToUtc } from "@/lib/planner/slots";
import { busyFor } from "./busy";
import { courseMultipliers, multiplierFor } from "./estimates";
import { readGoals } from "./goals";
import { withHub, type HubFailure } from "./hub";
import { DESCRIPTION, MARK, refProps, timezoneOf, withPlanLock } from "./plan";
import { planWeek, type BlockKind, type PlanInput, type Span, type Unplaced } from "./schedule";
import { syncSchedule } from "./sync";

/**
 * Replan after a change to one task (a Partly answer, a new due-soon task, a changed estimate, a rollover), moving the
 * fewest blocks. Unlike Plan my week it never rebuilds the plan:
 *  1. A future scheduler block that now overlaps busy time is moved in place (PATCH, same Google event id, so the hub
 *     keeps its progress-check state), to the rest of today first, then the week. If it fits nowhere it is deleted.
 *  2. The task's own future blocks are fitted to its minutes left (estimate x course multiplier): surplus is cut from
 *     the latest block first (shortened, or deleted when it would drop under 15 minutes); a shortfall gets new blocks
 *     in free time, the rest of today first, then the week.
 * No other block is touched. Then the plan is pushed to the hub. No model is involved.
 */
export type ReplanReason = "partly" | "new_due_soon" | "estimate_changed" | "rollover";
export type ReplanOutcome =
  | { status: "ok"; taskId: string; deleted: number; created: number; moved: number; shortened: number; unplaced: Unplaced[]; synced: boolean }
  | { status: "busy" }
  | { status: "hub"; failure: HubFailure }
  | { status: "error"; error: string };

type Row = { id: string; kind: BlockKind; ref_id: string; title: string; start: string; end: string; external_event_id: string | null };
const MIN = 60_000;
const DAYS = 7;
const MIN_BLOCK_MIN = 15;

const REASONS: ReplanReason[] = ["partly", "new_due_soon", "estimate_changed", "rollover"];

export async function runReplan(db: Db, user: { id: string }, opts: { taskId: string; reason: string; now?: Date }): Promise<ReplanOutcome> {
  const reason = (REASONS as string[]).includes(opts.reason) ? opts.reason : "other";
  return withPlanLock(user.id, () => run(db, user.id, opts.taskId, reason, opts.now ?? new Date()));
}

async function run(db: Db, userId: string, taskId: string, reason: string, now: Date): Promise<ReplanOutcome> {
  const hub = await withHub(async (c) => {
    const [open, doing] = await Promise.all([c.listTasks({ status: "open" }), c.listTasks({ status: "in_progress" })]);
    return [...open, ...doing];
  });
  if (!hub.ok) return { status: "hub", failure: hub };

  const tz = timezoneOf(db, userId);
  const goals = { ...readGoals(db, userId), courseHours: [] }; // course top-ups belong to Plan my week, not to a replan
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  const weekEnd = new Date(nowMs + DAYS * 86_400_000).toISOString();
  const todayEnd = zonedToUtc(addDays(localDate(nowMs, tz), 1), "00:00", tz);
  const busy = busyFor(db, userId, nowIso, weekEnd);
  const rows = db
    .prepare(`SELECT id,kind,ref_id,title,"start","end",external_event_id FROM ops_blocks WHERE user_id=? AND "end" > ? ORDER BY "start", id`)
    .all(userId, new Date(nowMs - 86_400_000).toISOString()) as Row[];
  const span = (r: Row): Span => ({ start: r.start, end: r.end });
  const len = (r: { start: string; end: string }) => Math.round((Date.parse(r.end) - Date.parse(r.start)) / MIN);
  const future = (r: Row) => Date.parse(r.start) >= nowMs;
  const tasks = new Map(hub.value.map((t) => [t.id, t]));

  /** First free place for `minutes` (in one piece when whole), rest of today first, then the week; null if none. */
  const place = (minutes: number, due: string | null, others: Row[], whole: boolean): Span[] => {
    const base: PlanInput = {
      now, days: DAYS, tz, goals, jobs: [], busy, kept: others.map(span),
      tasks: [{ id: "x", title: "x", due_at: due ?? weekEnd, estimate_min: minutes }],
      ...(whole ? { minChunkMin: minutes } : {}),
    };
    const today = planWeek({ ...base, until: todayEnd }).blocks;
    const got = today.reduce((t, b) => t + len(b), 0);
    if (got >= minutes) return today;
    const rest = planWeek({ ...base, kept: [...base.kept, ...today], tasks: [{ ...base.tasks[0], estimate_min: minutes - got }], ...(whole ? { minChunkMin: minutes } : {}) }).blocks;
    if (whole && !today.length && rest.length !== 1) return [];
    return [...today, ...rest];
  };

  let deleted = 0;
  let created = 0;
  let moved = 0;
  let shortened = 0;
  const unplaced: Unplaced[] = [];
  let cal: { calId: string; call: GoogleCall } | null = null;
  const calendar = async () => {
    if (cal) return cal;
    const t = await openPlannerCalendar(db, userId);
    if (t.kind === "none") throw new Error("no Google account is linked to host the Planner calendar");
    if (t.kind === "error") throw new Error(t.error);
    cal = { calId: t.calId, call: t.call };
    return cal;
  };
  const evPath = (calId: string, id?: string) => `/calendars/${encodeURIComponent(calId)}/events${id ? `/${encodeURIComponent(id)}` : ""}`;
  const dropLocal = (r: Row) => {
    db.prepare("DELETE FROM ops_blocks WHERE id=?").run(r.id);
    rows.splice(rows.indexOf(r), 1);
    deleted++;
  };
  /** Moves or resizes a block; false when its Google event is gone (deleted by hand), and the local row is dropped. */
  const patch = async (r: Row, start: string, end: string): Promise<boolean> => {
    const { calId, call } = await calendar();
    if (r.external_event_id) {
      try {
        await call("move scheduler event", "PATCH", evPath(calId, r.external_event_id), { start: { dateTime: start }, end: { dateTime: end } });
      } catch (err) {
        if (err instanceof HttpError && (err.status === 404 || err.status === 410)) {
          dropLocal(r);
          return false;
        }
        throw err;
      }
    }
    db.prepare(`UPDATE ops_blocks SET "start"=?, "end"=? WHERE id=?`).run(start, end, r.id);
    r.start = start;
    r.end = end;
    return true;
  };
  const remove = async (r: Row) => {
    const { calId, call } = await calendar();
    if (r.external_event_id) {
      try {
        await call("delete scheduler event", "DELETE", evPath(calId, r.external_event_id));
      } catch (err) {
        if (!(err instanceof HttpError && (err.status === 404 || err.status === 410))) throw err;
      }
    }
    dropLocal(r);
  };

  try {
    // 1. future blocks that now overlap busy time move in place
    const clash = (r: Row) => busy.some((b) => Date.parse(b.start) < Date.parse(r.end) && Date.parse(r.start) < Date.parse(b.end));
    for (const r of rows.filter((x) => future(x) && clash(x))) {
      const spot = place(len(r), r.kind === "task" ? (tasks.get(r.ref_id)?.due_at ?? null) : null, rows.filter((x) => x !== r), true);
      if (spot.length === 1) {
        if (await patch(r, spot[0].start, spot[0].end)) moved++;
      } else {
        unplaced.push({ kind: r.kind, ref_id: r.ref_id, title: r.title, minutes: len(r) });
        await remove(r);
      }
    }

    // 2. fit the task's own future blocks to its minutes left
    const t = tasks.get(taskId);
    const course = typeof t?.meta?.course === "string" ? t.meta.course : null;
    // Not in the open list: done or dropped, so its future blocks go. Open without an estimate: left as they are.
    const unknownSize = !!t && !(t.estimate_min && t.estimate_min > 0);
    const needed = t && !unknownSize ? Math.round(t.estimate_min! * multiplierFor(courseMultipliers(db, userId), course)) : 0;
    const mine = () => rows.filter((x) => future(x) && x.kind === "task" && x.ref_id === taskId);
    let surplus = unknownSize ? 0 : mine().reduce((s, x) => s + len(x), 0) - needed;
    for (const r of mine().sort((a, b) => Date.parse(b.start) - Date.parse(a.start))) {
      if (surplus <= 0) break;
      const l = len(r);
      // Shorten rather than delete and recreate (a new event id would repeat the hub's progress check); a block is
      // never cut under 15 minutes, so a few minutes of surplus may stay.
      if (l > surplus) {
        if (await patch(r, r.start, new Date(Date.parse(r.start) + Math.max(Math.min(l, MIN_BLOCK_MIN), l - surplus) * MIN).toISOString())) shortened++;
        surplus = 0;
      } else {
        surplus -= l;
        await remove(r);
      }
    }
    if (surplus < 0 && t) {
      const want = -surplus;
      const spots = place(want, t.due_at, rows, false);
      for (const s of spots) {
        const { calId, call } = await calendar();
        const ev = await call<{ id: string }>("create scheduler event", "POST", evPath(calId), {
          summary: t.title, start: { dateTime: s.start }, end: { dateTime: s.end }, description: DESCRIPTION.task,
          extendedProperties: { private: { [MARK]: "1", ...refProps({ kind: "task", ref_id: t.id }) } },
        });
        const row: Row = { id: randomUUID(), kind: "task", ref_id: t.id, title: t.title, start: s.start, end: s.end, external_event_id: ev.id };
        db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id) VALUES(?,?,?,?,?,?,?,?,?)`)
          .run(row.id, userId, "task", t.id, t.title, s.start, s.end, calId, ev.id);
        rows.push(row);
        created++;
      }
      const got = spots.reduce((x, s) => x + len(s), 0);
      if (got < want) unplaced.push({ kind: "task", ref_id: t.id, title: t.title, minutes: want - got });
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : "unknown error";
    console.error(`ops replan: error ${error} task=${taskId} reason=${reason} (moved=${moved} deleted=${deleted} created=${created})`);
    // What was changed before the failure still reaches the hub.
    await syncSchedule(db, userId, now);
    return { status: "error", error };
  }

  const synced = await syncSchedule(db, userId, now);
  console.log(`ops replan: ok task=${taskId} reason=${reason} moved=${moved} shortened=${shortened} deleted=${deleted} created=${created} synced=${synced}`);
  return { status: "ok", taskId, deleted, created, moved, shortened, unplaced, synced };
}
