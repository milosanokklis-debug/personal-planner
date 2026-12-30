import type { JobState } from "./job-state";
import type { BoardJob } from "./work-mode-board";
import { dayKey } from "./work-mode-stats";
import { DEFAULT_ZONE } from "./zone";

/** Repo page job filters: pure functions of board jobs and `now`. Client-safe. */
export const LIVE_EXCLUDED: JobState[] = ["draft", "done", "failed", "dead", "cancelled"];
export const isLiveJob = (state: JobState) => !LIVE_EXCLUDED.includes(state);

export const STATE_GROUPS = {
  needs_you: { label: "Needs you", states: ["questions", "needs_answers", "awaiting_approval"] },
  running: { label: "Running", states: ["ready", "claimed", "qualifying", "approved", "building", "running"] },
  in_review: { label: "In review", states: ["review"] },
  draft: { label: "Draft", states: ["draft"] },
  done: { label: "Done", states: ["done"] },
  failed: { label: "Failed", states: ["failed", "dead"] },
  cancelled: { label: "Cancelled", states: ["cancelled"] },
} as const satisfies Record<string, { label: string; states: readonly string[] }>;
export type StateGroup = keyof typeof STATE_GROUPS;

export const stateGroup = (state: JobState): StateGroup | null =>
  (Object.keys(STATE_GROUPS) as StateGroup[]).find((g) => (STATE_GROUPS[g].states as readonly string[]).includes(state)) ?? null;

export type JobFilter = {
  show: "live" | "all";
  range: "any" | "24h" | "7d" | "30d" | "custom";
  from?: string;
  to?: string;
  group: "any" | StateGroup;
  agent: "any" | "none" | string;
};
export const DEFAULT_FILTER: JobFilter = { show: "live", range: "any", group: "any", agent: "any" };

const HOUR_MS = 3_600_000;
const PRESET_MS = { "24h": 24 * HOUR_MS, "7d": 7 * 24 * HOUR_MS, "30d": 30 * 24 * HOUR_MS } as const;

function inRange(j: BoardJob, f: JobFilter, now: number, zone: string): boolean {
  if (f.range === "any") return true;
  const at = j.lastActivity ?? j.lastProgress?.at;
  const t = at ? Date.parse(at) : Number.NaN;
  if (Number.isNaN(t)) return false;
  if (f.range !== "custom") return now - t <= PRESET_MS[f.range];
  const day = dayKey(t, zone);
  return (!f.from || day >= f.from) && (!f.to || day <= f.to);
}

export function filterJobs(jobs: BoardJob[], f: JobFilter, now: number, zone = DEFAULT_ZONE): BoardJob[] {
  return jobs.filter(
    (j) =>
      (f.show === "all" || isLiveJob(j.state)) &&
      (f.group === "any" || stateGroup(j.state) === f.group) &&
      (f.agent === "any" || (f.agent === "none" ? !j.agent : j.agent === f.agent)) &&
      inRange(j, f, now, zone),
  );
}

export const agentsOf = (jobs: BoardJob[]): string[] => [...new Set(jobs.flatMap((j) => (j.agent ? [j.agent] : [])))].sort();
