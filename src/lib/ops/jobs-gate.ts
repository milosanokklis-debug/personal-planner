import { HubError, type Job, type JobFilter } from "@ops-hub/client";
import { hubChanges, type PersonClient } from "./hub";

/** The full list is read at least this often, so a change the stamp or updated_since misses shows within 30 minutes. */
const FULL_READ_MS = 1_800_000;
/** updated_since starts this far before the newest time seen: writes are stamped before they commit. */
const OVERLAP_MS = 60_000;

let last: { seq: number | null; at: number; jobs: Job[]; newest: string | null } | null = null;

/** The newest time on any of the jobs (activity, questions, flags, progress), from the hub's clock, never ours. */
function newestOf(jobs: Job[], from: string | null): string | null {
  let n = from;
  const see = (t: string | null | undefined) => {
    if (t && (n === null || t > n)) n = t;
  };
  for (const j of jobs) {
    see(j.last_activity_at);
    for (const q of j.questions ?? []) [q.asked_at, q.answered_at].forEach(see);
    for (const f of j.flags ?? []) [f.set_at, f.cleared_at].forEach(see);
    for (const p of j.progress ?? []) see(p.at);
  }
  return n;
}

/** The jobs changed since the newest time seen, or null when the hub cannot say (before v3.46 it answers 422). */
async function changedJobs(c: PersonClient, newest: string): Promise<Job[] | null> {
  const f: JobFilter & { updated_since: string } = { updated_since: new Date(Date.parse(newest) - OVERLAP_MS).toISOString() };
  try {
    return await c.listJobs(f);
  } catch (e) {
    if (e instanceof HubError && e.status === 422) return null;
    throw e;
  }
}

let inflight: Promise<Job[]> | null = null;

/**
 * Every hub job, one list shared by every page and poll (resource budget: the full list reads every job row on the hub).
 * Calls made while a read runs join it. Reads GET /changes first: no change returns the kept list; a change reads only
 * the changed jobs (hub v3.46) and replaces them by id. A full read every 1800 s, and on every poll against a hub
 * without GET /changes. A failed read keeps nothing.
 */
export function gatedJobs(c: PersonClient): Promise<Job[]> {
  inflight ??= read(c).finally(() => {
    inflight = null;
  });
  return inflight;
}

async function read(c: PersonClient): Promise<Job[]> {
  const now = Date.now();
  const stamp = await hubChanges(last?.seq ?? null);
  if (last && stamp && now - last.at < FULL_READ_MS) {
    if (!stamp.changed) return last.jobs;
    const changed = last.newest === null ? null : await changedJobs(c, last.newest);
    if (changed) {
      const byId = new Map(changed.map((j) => [j.id, j]));
      const kept = new Set(last.jobs.map((j) => j.id));
      const jobs = [...last.jobs.map((j) => byId.get(j.id) ?? j), ...changed.filter((j) => !kept.has(j.id))];
      last = { ...last, seq: stamp.seq, jobs, newest: newestOf(changed, last.newest) };
      return jobs;
    }
  }
  const jobs = await c.listJobs();
  last = { seq: stamp?.seq ?? null, at: now, jobs, newest: newestOf(jobs, null) };
  return jobs;
}
