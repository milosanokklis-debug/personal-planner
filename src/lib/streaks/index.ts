import { randomUUID } from "node:crypto";
import type { openDb } from "@/lib/db";
import { computeStreak, etDay } from "./logic";

/** Recompute the user streak row (goal_id NULL) and one row per goal from todos.done_at. */
export function recomputeStreaks(db: ReturnType<typeof openDb>, userId: string, today: string): void {
  const todos = db
    .prepare("SELECT goal_id, done_at FROM todos WHERE user_id=? AND done_at IS NOT NULL")
    .all(userId) as { goal_id: string | null; done_at: string }[];
  const goals = db.prepare("SELECT id FROM goals WHERE user_id=?").all(userId) as { id: string }[];

  const all = new Set<string>();
  const byGoal = new Map<string, Set<string>>(goals.map((g) => [g.id, new Set<string>()]));
  for (const t of todos) {
    const day = etDay(t.done_at);
    all.add(day);
    byGoal.get(t.goal_id ?? "")?.add(day);
  }

  const upsert = db.prepare(
    `INSERT INTO streaks(id,user_id,goal_id,"current",best,last_day,freeze_used_week)
     VALUES(?,?,?,?,?,?,?)
     ON CONFLICT(user_id, COALESCE(goal_id,'')) DO UPDATE SET
       "current"=excluded."current",
       best=MAX(best, excluded.best),
       last_day=excluded.last_day,
       freeze_used_week=excluded.freeze_used_week,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  );
  const write = (goalId: string | null, days: Set<string>) => {
    const r = computeStreak(days, today);
    upsert.run(randomUUID(), userId, goalId, r.current, r.best, r.lastDay, r.freezeUsedWeek);
  };
  db.transaction(() => {
    write(null, all);
    for (const [id, days] of byGoal) write(id, days);
  })();
}
