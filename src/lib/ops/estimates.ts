import type { Db } from "@/lib/db";

/**
 * Estimates: the first estimate the planner saw for each hub task and, when the task is done, the actual minutes of
 * the scheduler blocks it used (blocks in ops_blocks with kind task and its id, up to the time it was seen done).
 * The per-course multiplier is total actual over total first estimate of the done tasks of that course, clamped to
 * 0.5..3; with no done task it is 1. The scheduler multiplies a task's estimate_min by its course's multiplier.
 */
export type EstimateRow = { task_id: string; course: string | null; first_estimate_min: number; actual_min: number | null; done_at: string | null };
export type Multipliers = Map<string, number>;

const MIN_MULT = 0.5;
const MAX_MULT = 3;
const courseKey = (c: string | null | undefined) => (c ?? "").trim().toLowerCase();

/** Stores the first estimate of each task that has one; later changes keep the first. */
export function noteEstimates(db: Db, userId: string, tasks: { id: string; estimate_min: number | null; course?: string | null }[]): void {
  const ins = db.prepare("INSERT OR IGNORE INTO ops_task_estimates(user_id,task_id,course,first_estimate_min) VALUES(?,?,?,?)");
  db.transaction(() => {
    for (const t of tasks) if (t.estimate_min && t.estimate_min > 0) ins.run(userId, t.id, t.course?.trim() || null, Math.round(t.estimate_min));
  })();
}

/** Marks tasks done and records their actual minutes from the blocks that started before now. Once per task. */
export function recordActuals(db: Db, userId: string, doneTaskIds: string[], now: Date): void {
  const nowIso = now.toISOString();
  const used = db.prepare(`SELECT "start","end" FROM ops_blocks WHERE user_id=? AND kind='task' AND ref_id=? AND "start" < ?`);
  const set = db.prepare("UPDATE ops_task_estimates SET actual_min=?, done_at=? WHERE user_id=? AND task_id=? AND done_at IS NULL");
  db.transaction(() => {
    for (const id of doneTaskIds) {
      const rows = used.all(userId, id, nowIso) as { start: string; end: string }[];
      const ms = rows.reduce((t, b) => t + Math.max(0, Math.min(Date.parse(b.end), now.getTime()) - Date.parse(b.start)), 0);
      set.run(Math.round(ms / 60_000), nowIso, userId, id);
    }
  })();
}

export function readEstimate(db: Db, userId: string, taskId: string): EstimateRow | undefined {
  return db.prepare("SELECT task_id,course,first_estimate_min,actual_min,done_at FROM ops_task_estimates WHERE user_id=? AND task_id=?").get(userId, taskId) as
    | EstimateRow
    | undefined;
}

export function listEstimates(db: Db, userId: string): EstimateRow[] {
  return db.prepare("SELECT task_id,course,first_estimate_min,actual_min,done_at FROM ops_task_estimates WHERE user_id=? ORDER BY created_at DESC").all(userId) as EstimateRow[];
}

/** Per course (lowercase key): clamp(sum actual / sum first estimate) over done tasks with an actual. */
export function courseMultipliers(db: Db, userId: string): Multipliers {
  const rows = db
    .prepare(
      `SELECT lower(trim(course)) AS k, sum(actual_min) AS a, sum(first_estimate_min) AS e FROM ops_task_estimates
       WHERE user_id=? AND done_at IS NOT NULL AND actual_min > 0 AND course IS NOT NULL AND trim(course) <> '' GROUP BY k`,
    )
    .all(userId) as { k: string; a: number; e: number }[];
  return new Map(rows.filter((r) => r.e > 0).map((r) => [r.k, Math.min(MAX_MULT, Math.max(MIN_MULT, r.a / r.e))]));
}

export const multiplierFor = (m: Multipliers, course: string | null | undefined): number => m.get(courseKey(course)) ?? 1;
