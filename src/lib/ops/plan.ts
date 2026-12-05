import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { HttpError } from "@/lib/integrations/http";
import { openPlannerCalendar } from "@/lib/integrations/google/planner-calendar";
import { busyFor } from "./busy";
import { syncSchedule } from "./sync";
import { courseMultipliers, multiplierFor, noteEstimates, recordActuals } from "./estimates";
import { readGoals } from "./goals";
import { withHub, type HubFailure } from "./hub";
import { planWeek, type GoalReport, type PlannedBlock, type Unplaced } from "./schedule";

/**
 * "Plan my week" end to end: hub tasks and jobs in, blocks out to the Planner calendar only.
 * A run replaces only the scheduler's own future events (private property opsScheduler=1); events of the planner's
 * plan runs (plannerSessionId), past or started scheduler blocks and anything else on the calendar are never touched.
 * No model is involved.
 */
export type PlanOutcome =
  | { status: "ok"; dryRun: boolean; blocks: PlannedBlock[]; unplaced: Unplaced[]; goals: GoalReport[]; created: number; deleted: number; synced?: boolean }
  | { status: "busy" }
  | { status: "hub"; failure: HubFailure }
  | { status: "error"; error: string };

const DAYS = 7;
export const DESCRIPTION: Record<PlannedBlock["kind"], string> = {
  task: "Work block from Plan my week (hub task).",
  job: "Work block from Plan my week (work-lane job).",
  course: "Study block from Plan my week (course-hours goal).",
};
/** The private properties that tie a Google event to what it is for. */
export const refProps = (b: Pick<PlannedBlock, "kind" | "ref_id">): Record<string, string> =>
  b.kind === "task" ? { opsTaskId: b.ref_id } : b.kind === "job" ? { opsJobId: b.ref_id } : { opsCourse: b.ref_id.replace(/^course:/, "") };
export const MARK = "opsScheduler";
type GEvent = { id: string; start?: { dateTime?: string; date?: string }; extendedProperties?: { private?: Record<string, string> } };

// One server process per DB (docs/architecture.md), so an in-process lock is enough to stop a double press.
const g = globalThis as unknown as { __opsPlanRunning?: Set<string> };
const running = (g.__opsPlanRunning ??= new Set<string>());

export function timezoneOf(db: Db, userId: string): string {
  const r = db.prepare("SELECT timezone FROM user_settings WHERE user_id=?").get(userId) as { timezone: string } | undefined;
  const tz = r?.timezone || "America/New_York";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "America/New_York"; // a bad stored zone must not break the plan
  }
}

/** Runs fn unless a plan or replan is already running for this user (then "busy"). */
export async function withPlanLock<T>(userId: string, fn: () => Promise<T>): Promise<T | { status: "busy" }> {
  if (running.has(userId)) return { status: "busy" };
  running.add(userId);
  try {
    return await fn();
  } finally {
    running.delete(userId);
  }
}

export async function runPlanWeek(db: Db, user: { id: string }, opts: { dryRun?: boolean; now?: Date } = {}): Promise<PlanOutcome> {
  return withPlanLock(user.id, () => run(db, user.id, opts.dryRun ?? false, opts.now ?? new Date()));
}

async function run(db: Db, userId: string, dryRun: boolean, now: Date): Promise<PlanOutcome> {
  const hub = await withHub(async (c) => {
    const [open, doing, jobs] = await Promise.all([c.listTasks({ status: "open" }), c.listTasks({ status: "in_progress" }), c.listJobs({ open: "1" })]);
    return { tasks: [...open, ...doing], jobs };
  });
  if (!hub.ok) return { status: "hub", failure: hub };
  // Done tasks only feed the estimates; a failure there must not stop the plan.
  const done = dryRun ? null : await withHub((c) => c.listTasks({ status: "done" }));

  const tasks = hub.value.tasks.map((t) => ({ ...t, course: typeof t.meta?.course === "string" ? t.meta.course : null }));
  if (!dryRun) {
    // Estimates: keep each task's first estimate, and record actual minutes for tasks the hub now reports done.
    noteEstimates(db, userId, tasks);
    if (done?.ok) recordActuals(db, userId, done.value.map((t) => t.id), now);
  }
  const mult = courseMultipliers(db, userId);
  const nowIso = now.toISOString();
  const to = new Date(now.getTime() + DAYS * 86_400_000).toISOString();
  const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
  // Blocks already started stay: busy for the new plan and counted toward today's ceiling. A task's estimate_min is
  // the owner's "minutes remaining", so started blocks are not subtracted from it again.
  const kept = db
    .prepare(`SELECT "start","end" FROM ops_blocks WHERE user_id=? AND "start" < ? AND "end" > ?`)
    .all(userId, nowIso, dayAgo) as { start: string; end: string }[];
  const plan = planWeek({
    now,
    days: DAYS,
    tz: timezoneOf(db, userId),
    goals: readGoals(db, userId),
    tasks: tasks.map((t) => ({ ...t, estimate_min: t.estimate_min ? Math.round(t.estimate_min * multiplierFor(mult, t.course)) : t.estimate_min })),
    jobs: hub.value.jobs,
    busy: busyFor(db, userId, nowIso, to),
    kept,
  });
  if (dryRun) return { status: "ok", dryRun, ...plan, created: 0, deleted: 0 };

  let created = 0;
  let deleted = 0;
  try {
    const target = await openPlannerCalendar(db, userId);
    if (target.kind === "none") return { status: "error", error: "no Google account is linked to host the Planner calendar" };
    if (target.kind === "error") return { status: "error", error: target.error };
    const { calId, call } = target;
    const evPath = `/calendars/${encodeURIComponent(calId)}/events`;

    // 1. the scheduler's own future events on Google (filtered here too, never trusting the query alone)
    const mine: GEvent[] = [];
    let page: string | undefined;
    do {
      const params = new URLSearchParams({ privateExtendedProperty: `${MARK}=1`, timeMin: nowIso, singleEvents: "true", maxResults: "2500", showDeleted: "false" });
      if (page) params.set("pageToken", page);
      const r = await call<{ items?: GEvent[]; nextPageToken?: string }>("list scheduler events", "GET", evPath, undefined, params);
      for (const e of r.items ?? []) {
        const p = e.extendedProperties?.private ?? {};
        const start = Date.parse(e.start?.dateTime ?? e.start?.date ?? "");
        if (p[MARK] === "1" && !p.plannerSessionId && start >= now.getTime()) mine.push(e);
      }
      page = r.nextPageToken;
    } while (page);

    // 2. delete them, each local row right after its Google event (a failure midway leaves both sides matching),
    //    then any future local rows left without an event
    const dropLocal = db.prepare("DELETE FROM ops_blocks WHERE user_id=? AND external_event_id=?");
    for (const e of mine) {
      try {
        await call("delete scheduler event", "DELETE", `${evPath}/${encodeURIComponent(e.id)}`);
      } catch (err) {
        if (!(err instanceof HttpError && (err.status === 404 || err.status === 410))) throw err;
      }
      dropLocal.run(userId, e.id);
      deleted++;
    }
    db.prepare(`DELETE FROM ops_blocks WHERE user_id=? AND "start" >= ?`).run(userId, nowIso);

    // 3. create each block on Google, then its local row (local rows always match Google, even after a failure)
    const insert = db.prepare(
      `INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id) VALUES(?,?,?,?,?,?,?,?,?)`,
    );
    for (const b of plan.blocks) {
      const ev = await call<{ id: string }>("create scheduler event", "POST", evPath, {
        summary: b.title,
        start: { dateTime: b.start },
        end: { dateTime: b.end },
        description: DESCRIPTION[b.kind],
        extendedProperties: { private: { [MARK]: "1", ...refProps(b) } },
      });
      insert.run(randomUUID(), userId, b.kind, b.ref_id, b.title, b.start, b.end, calId, ev.id);
      created++;
    }
    const synced = await syncSchedule(db, userId, now);
    console.log(`ops plan week: ok created=${created} deleted=${deleted} unplaced=${plan.unplaced.length} synced=${synced}`);
    return { status: "ok", dryRun, ...plan, created, deleted, synced };
  } catch (e) {
    const error = e instanceof Error ? e.message : "unknown error";
    console.error(`ops plan week: error ${error} (created=${created} deleted=${deleted})`);
    // Old future blocks may already be gone and only some new ones made; local rows still match Google, and the
    // next run replaces whatever is there.
    const partly = deleted || created ? ` (plan partly written: ${deleted} old blocks removed, ${created} new; run it again)` : "";
    return { status: "error", error: `${error}${partly}` };
  }
}

/** Future scheduler blocks, from the local table only (works without the hub or Google). */
export function futureBlockCount(db: Db, userId: string, now: Date = new Date()): number {
  return (db.prepare(`SELECT count(*) AS n FROM ops_blocks WHERE user_id=? AND "start" >= ?`).get(userId, now.toISOString()) as { n: number }).n;
}
