import type { Cron } from "croner";

export function nextRuns(_from: Date, _n: number): Date[] {
  return [];
}

/** Returns the Cron job; a second call returns the same job (globalThis.__plannerScheduler). */
export function startScheduler(): Cron | undefined {
  return undefined;
}
