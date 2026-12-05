import type { Job } from "@ops-hub/client";
import { hubChanges, type PersonClient } from "./hub";

/** At least this often the full list is read anyway, so a change the stamp misses shows within 5 minutes. */
const FULL_READ_MS = 300_000;

let last: { seq: number | null; at: number; jobs: Job[] } | null = null;

/**
 * Every hub job, for the polled board and dashboard (resource budget: the full list reads every job row on the hub).
 * Reads GET /changes first and returns the last list while the stamp has not moved, for up to 300 s.
 */
export async function gatedJobs(c: PersonClient): Promise<Job[]> {
  const now = Date.now();
  const stamp = await hubChanges(last?.seq ?? null);
  if (last && stamp && !stamp.changed && now - last.at < FULL_READ_MS) return last.jobs;
  const jobs = await c.listJobs();
  last = { seq: stamp?.seq ?? null, at: now, jobs };
  return jobs;
}
