import { HubError, type AgentRun, type DeviceUsage, type JobPr, type RunSummary } from "@ops-hub/client";
import type { Lane } from "./lane";
import { withHub, type HubResult, type PersonClient } from "./hub";

/** The hub's v3.17 data behind the Work Mode usage panels, for one lane. A null part: the hub has no such route yet. */
export type LaneUsage = {
  windows: DeviceUsage[] | null;
  summaries: { 1: RunSummary | null; 7: RunSummary | null };
  running: AgentRun[] | null;
  recent: AgentRun[] | null;
  prs: JobPr[] | null;
};

/** PR counts look back this many days. */
export const PR_DAYS = 14;

/** An old hub (before contract v3.17) answers 404 to the new routes: that part is "no data yet", not an error. */
const orMissing = <T,>(p: Promise<T>): Promise<T | null> =>
  p.catch((e: unknown) => {
    if (e instanceof HubError && e.status === 404) return null;
    throw e;
  });

/** The lane's usage windows, run summaries (1 and 7 days), running and recent runs, and PRs of the last 14 days. */
export async function fetchLaneUsage(c: PersonClient, lane: Lane, now: number): Promise<LaneUsage> {
  const since = new Date(now - PR_DAYS * 86_400_000).toISOString();
  const [windows, day, week, running, recent, prs] = await Promise.all([
    orMissing(c.getUsageWindows({ lane })),
    orMissing(c.runSummary({ lane, days: 1 })),
    orMissing(c.runSummary({ lane, days: 7 })),
    orMissing(c.listRuns({ lane, running: true, limit: 50 })),
    orMissing(c.listRuns({ lane, limit: 30 })),
    orMissing(c.listPrs({ lane, since })),
  ]);
  return { windows, summaries: { 1: day, 7: week }, running, recent, prs };
}

/** Server-only: the same, through withHub (never throws for hub trouble). */
export const loadLaneUsage = (lane: Lane, now: number): Promise<HubResult<LaneUsage>> => withHub((c) => fetchLaneUsage(c, lane, now));
