import type { Lane, Project, ProjectSection, ProjectState, ProjectSummary, ProjectUsage, RunSummary } from "@ops-hub/client";
import type { ProjectStatus } from "./work-mode-stats";

/** Client-safe project helpers (hub v3.27 to v3.32). */

/** Finished sections over all sections, from a project's sections or a summary's counts. */
export function sectionProgress(s: Pick<ProjectSection, "state">[] | ProjectSummary["sections"]): { done: number; total: number } {
  if (Array.isArray(s)) return { done: s.filter((x) => x.state === "done").length, total: s.length };
  return { done: s.done, total: s.total };
}

/** Plan and section jobs count toward the cap; the owner's own change jobs are shown but never counted. */
export function usageRows(p: Pick<Project, "usage" | "usage_manual">): { counted: boolean; label: string; usage: ProjectUsage }[] {
  return [
    { counted: true, label: "Counted (plan and section jobs)", usage: p.usage },
    { counted: false, label: "Manual (your jobs, not counted)", usage: p.usage_manual },
  ];
}

export type WeeklyShare = { pct: number; cap: number; over: boolean; text: string };

/** The lane's project share of the week's cost (the hub's run summary, v3.31), against the lane's cap; null without data. */
export function weeklyShare(s: Pick<RunSummary, "totals" | "projects"> | null, cap: number): WeeklyShare | null {
  if (!s?.projects) return null;
  const pct = s.totals.cost_usd > 0 ? Math.round((s.projects.cost_usd / s.totals.cost_usd) * 100) : 0;
  return { pct, cap, over: pct > cap, text: `${pct}% of the week, cap ${cap}%` };
}

/** Hub v3.31: the personal lane's cap keeps the original setting name; v3.38 adds the hub lane's. */
const CAP_KEY = { personal: "project_usage_cap_pct", work: "project_usage_cap_pct_work", hub: "project_usage_cap_pct_hub" } as const satisfies Record<Lane, string>;
export const capKey = (lane: Lane) => CAP_KEY[lane];

/** The hub's default cap when the setting is absent. */
export const DEFAULT_CAP = 50;

/** The sidebar mark of a project state: a planning project waits for the owner's Start. */
export const PROJECT_STATUS: Record<ProjectState, ProjectStatus> = {
  planning: "needs_you", active: "running", paused: "idle", done: "done", archived: "done",
};
