import type { DeviceUsage, JobState, Lane, Project, ProjectSection, ProjectState, ProjectSummary, ProjectUsage, RunSummary } from "@ops-hub/client";
import type { BarPart } from "@/components/work-mode/charts";
import { isClosed, RUNNING, TZ, type ProjectStatus } from "./work-mode-stats";

/** Client-safe project helpers (hub v3.27 to v3.32). */

/** Finished sections over all sections, from a project's sections or a summary's counts. */
export function sectionProgress(s: Pick<ProjectSection, "state">[] | ProjectSummary["sections"]): { done: number; total: number } {
  if (Array.isArray(s)) return { done: s.filter((x) => x.state === "done").length, total: s.length };
  return { done: s.done, total: s.total };
}

/** Sections by state as StackedBar parts: done, running, failed, then the rest still to do (ready or blocked). */
export function sectionParts(s: Pick<ProjectSection, "state">[] | ProjectSummary["sections"]): BarPart[] {
  const n = (state: "done" | "active" | "failed" | "ready" | "blocked") => (Array.isArray(s) ? s.filter((x) => x.state === state).length : s[state]);
  return [
    { key: "done", label: "Done", count: n("done"), tone: "green" },
    { key: "active", label: "Running", count: n("active"), tone: "blue" },
    { key: "failed", label: "Failed", count: n("failed"), tone: "red" },
    { key: "todo", label: "To do", count: n("ready") + n("blocked"), tone: "plain" },
  ];
}

/** The section the owner would start next: the lowest-positioned ready one with no job and no start asked. */
export const nextSection = (sections: ProjectSection[]): ProjectSection | null =>
  [...sections].sort((a, b) => a.position - b.position).find((s) => s.state === "ready" && !s.job && !s.start_requested_at) ?? null;

const WAITS_FOR_OWNER: readonly JobState[] = ["needs_answers", "awaiting_approval"];

/** What waits for the owner: failed sections (Retry or Skip) and jobs waiting for answers or approval. */
export function needsYou(p: Pick<Project, "sections" | "jobs">): ({ kind: "section"; section: ProjectSection } | { kind: "job"; job: Project["jobs"][number] })[] {
  return [
    ...p.sections.filter((s) => s.state === "failed").map((section) => ({ kind: "section" as const, section })),
    ...p.jobs.filter((j) => WAITS_FOR_OWNER.includes(j.state)).map((job) => ({ kind: "job" as const, job })),
  ];
}

/** The project's counter: the hub's v3.90 `jobs` (every non-plan job and those done), else (older hub) its sections. */
export function jobCounter(p: Pick<ProjectSummary, "sections"> & { jobs?: { total: number; done: number } }): { done: number; total: number; unit: "jobs" | "sections" } {
  return p.jobs ? { done: p.jobs.done, total: p.jobs.total, unit: "jobs" } : { ...sectionProgress(p.sections), unit: "sections" };
}

/** The same job counter from a project's own job list, as the hub counts it. */
export function projectJobCount(p: Pick<Project, "jobs">): { done: number; total: number } {
  const counted = p.jobs.filter((j) => j.project_role !== "plan");
  return { done: counted.filter((j) => j.state === "done").length, total: counted.length };
}

/** Hub v3.74 adds `section_key` to project jobs; an older hub omits it. */
type ProjectJob = Project["jobs"][number] & { section_key?: string | null };
type StepEntry = { kind: "section"; key: string; section: ProjectSection } | { kind: "job"; key: string; job: ProjectJob; sectionKey: string | null };

/** Every working job of the project, whatever its role: the shared RUNNING set plus review. */
export const runningJobs = (p: Pick<Project, "jobs">): ProjectJob[] => p.jobs.filter((j) => RUNNING.includes(j.state) || j.state === "review");

/** The section a job was made for: the hub's `section_key`, else (older hub) the section whose current job it is. */
const sectionOf = (p: Pick<Project, "sections">, j: ProjectJob): string | null =>
  j.section_key !== undefined ? j.section_key : (p.sections.find((s) => s.job?.id === j.id)?.key ?? null);

/** Jobs that count as their own step: every job but a section's current one (that one is the section's state). */
const ownJobs = (p: Pick<Project, "sections" | "jobs">) => p.jobs.filter((j) => !p.sections.some((s) => s.job?.id === j.id));

/** Sections plus every other job of the project; such a job counts toward the total, and is done once closed. */
export function projectProgress(p: Pick<Project, "sections" | "jobs">): { done: number; total: number } {
  const s = sectionProgress(p.sections);
  const own = ownJobs(p);
  return { done: s.done + own.filter(isClosed).length, total: s.total + own.length };
}

/**
 * The step list: sections by position, each followed by its own jobs (every try), then the other jobs right after the
 * last section whose job came before them in the project's job list (the hub lists jobs oldest first). Every job is
 * one entry. Finished entries only when asked for.
 */
export function stepEntries(p: Pick<Project, "sections" | "jobs">, showFinished: boolean): StepEntry[] {
  const order = new Map(p.jobs.map((j, i) => [j.id, i]));
  const sections = [...p.sections].sort((a, b) => a.position - b.position);
  const keys = new Set(sections.map((s) => s.key));
  const after = (j: ProjectJob) => sections.filter((s) => s.job && (order.get(s.job.id) ?? Infinity) < (order.get(j.id) ?? 0)).at(-1)?.key;
  const jobs = p.jobs.map((job) => {
    const section = sectionOf(p, job);
    const own = section !== null && keys.has(section);
    return { job, section, own, anchor: own ? section : after(job) };
  });
  const jobsAfter = (anchor?: string): StepEntry[] =>
    [...jobs.filter((x) => x.anchor === anchor && x.own), ...jobs.filter((x) => x.anchor === anchor && !x.own)]
      .map(({ job, section }) => ({ kind: "job", key: job.id, job, sectionKey: section }));
  const all: StepEntry[] = [...jobsAfter(undefined), ...sections.flatMap((section): StepEntry[] => [{ kind: "section", key: section.key, section }, ...jobsAfter(section.key)])];
  const finished = (e: StepEntry) => (e.kind === "section" ? e.section.state === "done" : isClosed(e.job));
  return showFinished ? all : all.filter((e) => !finished(e));
}

const noCost = ({ runs_without_cost: n }: ProjectUsage) => (n ? `${n} run${n === 1 ? "" : "s"} reported no cost` : null);

/** Plan and section jobs count toward the cap; the owner's own change jobs are shown but never counted. */
export function usageRows(p: Pick<Project, "usage" | "usage_manual">): { counted: boolean; label: string; usage: ProjectUsage; noCost: string | null }[] {
  return [
    { counted: true, label: "Counted (plan and section jobs)", usage: p.usage, noCost: noCost(p.usage) },
    { counted: false, label: "Manual (your jobs, not counted)", usage: p.usage_manual, noCost: noCost(p.usage_manual) },
  ];
}

export type WeeklyShare = { pct: number | null; cap: number; over: boolean; text: string; until: number | null };

const pct1 = (n: number) => `${Math.round(n * 10) / 10}%`;

/**
 * The lane's project share of the week, as the listener's cap check (ops-controller opsctl/projectcap.py) works it out:
 * weekly pct x projects' cost / all the lane's cost. Over when the cap is 0 or the share reaches it; never without a
 * weekly reading. Null when the hub's run summary has no projects field. `until` is the weekly reset while over.
 */
export function weeklyShare(s: Pick<RunSummary, "totals" | "projects"> | null, cap: number, weekly: { pct: number; resets_at: number } | null): WeeklyShare | null {
  if (!s?.projects) return null;
  const total = s.totals.cost_usd;
  const share = weekly && total > 0 ? (weekly.pct * s.projects.cost_usd) / total : null;
  const over = weekly !== null && (cap <= 0 || (share !== null && share >= cap));
  const text = weekly && share !== null
    ? `${pct1(share)} of the week (${pct1(weekly.pct)} used × ${Math.round((s.projects.cost_usd / total) * 100)}% on projects), cap ${cap}%`
    : `unknown share of the week, cap ${cap}%`;
  return { pct: share, cap, over, text, until: over && weekly ? weekly.resets_at : null };
}

/** "Thu 9:00 AM ET": a unix time as a weekday and time in the hub's time zone. */
export const etDayTime = (sec: number) =>
  `${new Date(sec * 1000).toLocaleString("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit" })} ET`;

/** The lane's newest seven_day reading whose reset is ahead (as the listener's Usage.weekly); null when there is none. */
export function laneWeekly(rows: DeviceUsage[] | null, lane: Lane, nowSec: number): { pct: number; resets_at: number } | null {
  let best: { at: number; pct: number; resets_at: number } | null = null;
  for (const r of rows ?? []) {
    const w = r.windows.seven_day;
    const at = Date.parse(r.observed_at);
    if (r.lane !== lane || typeof w?.pct !== "number" || typeof w.resets_at !== "number" || w.resets_at <= nowSec) continue;
    if (!best || at > best.at) best = { at, pct: w.pct, resets_at: w.resets_at };
  }
  return best && { pct: best.pct, resets_at: best.resets_at };
}

/** Hub v3.31: the personal lane's cap keeps the original setting name; v3.38 adds the hub lane's. */
const CAP_KEY = { personal: "project_usage_cap_pct", work: "project_usage_cap_pct_work", hub: "project_usage_cap_pct_hub" } as const satisfies Record<Lane, string>;
export const capKey = (lane: Lane) => CAP_KEY[lane];

/** Hub v3.77: an AUTO project waits at the done gate until the manager's final verification; an older hub omits both. */
export function doneGate(p: Pick<Project, "state" | "drive" | "verify_requested_at" | "verified_at">): string | null {
  if (p.state === "done" && p.verified_at)
    return `Verified ${new Date(p.verified_at).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  return p.state === "active" && p.drive === "auto" && p.verify_requested_at ? "Verifying before done" : null;
}

/** The hub's default cap when the setting is absent. */
export const DEFAULT_CAP = 50;

/** The sidebar mark of a project state: a planning project waits for the owner's Start. */
export const PROJECT_STATUS: Record<ProjectState, ProjectStatus> = {
  planning: "needs_you", active: "running", paused: "idle", done: "done", archived: "done",
};
