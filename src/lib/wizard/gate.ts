import type { Db } from "@/lib/db";

export type WizardScope = { essentials: true; mealsSleep: boolean; tasks: boolean; obligations: boolean; goals: boolean };

/** What the planner may build for this user: no row = only the essentials; completed = everything; else the steps done (never current_step). */
export function wizardScope(db: Db, userId: string): WizardScope {
  const r = db.prepare("SELECT status, steps_done FROM wizard_progress WHERE user_id = ?").get(userId) as { status: string; steps_done: string } | undefined;
  if (r?.status === "completed") return { essentials: true, mealsSleep: true, tasks: true, obligations: true, goals: true };
  let done: unknown = [];
  try { done = JSON.parse(r?.steps_done ?? "[]"); } catch { /* treat as nothing done */ }
  const has = (n: number) => Array.isArray(done) && done.includes(n);
  return { essentials: true, mealsSleep: has(2), tasks: has(3), obligations: has(4), goals: has(5) };
}
