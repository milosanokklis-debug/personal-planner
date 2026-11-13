import type { Db } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";

const inFlight = new Set<string>();

async function defaultRun(db: Db, userId: string): Promise<void> {
  const u = db.prepare("SELECT id, email FROM users WHERE id = ?").get(userId) as { id: string; email: string } | undefined;
  if (!u) return;
  await runForUser(u, "manual", { db });
}

/** Runs one planner run when the user has no planned sessions or runs and onboarding is not in progress. In-process guarded; never throws. */
export async function ensureFirstPlan(db: Db, userId: string, run?: (userId: string) => Promise<unknown>): Promise<void> {
  if (inFlight.has(userId)) return;
  inFlight.add(userId);
  try {
    const has = db.prepare("SELECT 1 FROM planned_sessions WHERE user_id = ? LIMIT 1").get(userId);
    if (has) return;
    // "Once" is persisted: any earlier run (even a failed one) means we already tried.
    if (db.prepare("SELECT 1 FROM agent_runs WHERE user_id = ? LIMIT 1").get(userId)) return;
    const ob = db.prepare("SELECT status FROM onboarding_profile WHERE user_id = ?").get(userId) as { status: string } | undefined;
    if (ob?.status === "in_progress") return;
    await (run ? run(userId) : defaultRun(db, userId));
  } catch {
    // fire-and-forget: a failed first plan must not break rendering
  } finally {
    inFlight.delete(userId);
  }
}
