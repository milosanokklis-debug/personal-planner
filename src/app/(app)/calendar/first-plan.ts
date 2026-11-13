import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { runPlanner } from "@/lib/planner";

const inFlight = new Set<string>();

async function defaultRun(db: Db, userId: string): Promise<void> {
  const u = db.prepare("SELECT id, email FROM users WHERE id = ?").get(userId) as { id: string; email: string } | undefined;
  if (!u) return;
  await runPlanner(u, { runId: randomUUID(), trigger: "manual", now: new Date(), db });
}

/** Runs one planner run when the user has no planned sessions (any status). In-process guarded; never throws. */
export async function ensureFirstPlan(db: Db, userId: string, run?: (userId: string) => Promise<unknown>): Promise<void> {
  if (inFlight.has(userId)) return;
  inFlight.add(userId);
  try {
    const has = db.prepare("SELECT 1 FROM planned_sessions WHERE user_id = ? LIMIT 1").get(userId);
    if (has) return;
    await (run ? run(userId) : defaultRun(db, userId));
  } catch {
    // fire-and-forget: a failed first plan must not break rendering
  } finally {
    inFlight.delete(userId);
  }
}
