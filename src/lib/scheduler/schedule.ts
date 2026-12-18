import { Cron } from "croner";
import { plannerEnabled } from "@/lib/planner-flag";
import { runForAllUsers } from "./run";

const PATTERN = "0 6,12,18 * * *";
const TZ = "America/New_York";

export function nextRuns(from: Date, n: number): Date[] {
  return new Cron(PATTERN, { timezone: TZ }).nextRuns(n, from);
}

/** Returns the Cron job; a second call returns the same job (globalThis.__plannerScheduler). Undefined while PLANNER_ENABLED is off. */
export function startScheduler(): Cron | undefined {
  if (!plannerEnabled()) {
    console.log("planner scheduler not started: PLANNER_ENABLED is off");
    return undefined;
  }
  const g = globalThis as { __plannerScheduler?: Cron };
  g.__plannerScheduler ??= new Cron(PATTERN, { timezone: TZ, catch: (e) => console.error("scheduler job failed:", e) }, () => runForAllUsers("cron"));
  return g.__plannerScheduler;
}
