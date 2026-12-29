import type { JobState, Lane, Project, ProjectInput, ProjectJobInput, ProjectKind, ProjectMode, ProjectState, ProjectSummary } from "@ops-hub/client";
import type { Estimate } from "./estimate";
import type { HubSend, PersonClient } from "./hub";
import { LANES } from "./labels";
import { isPriority, PRIORITY_ERROR } from "./priority";
import { LABEL_RE } from "./project-labels";
import { loadSchedules, type ProjectSchedule } from "./project-schedules";
import { DEFAULT_CAP, capKey, laneWeekly, nextSection, runningJobs, weeklyShare, type WeeklyShare } from "./projects-shape";
import { orMissing } from "./work-mode-usage";
import { REPO_RE } from "./work-mode-stats";

/** Server-side project helpers: request checks for the routes (hub v3.27) and the page loaders. */
type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const repoOf = (v: unknown) => (typeof v === "string" && v.length <= 200 && REPO_RE.test(v) ? v : null);

/** The states the owner sets; planning and done are the hub's own. */
export const OWNER_STATES = ["active", "paused", "archived"] as const satisfies readonly ProjectState[];
export const parseOwnerState = (v: unknown) => (OWNER_STATES as readonly unknown[]).includes(v) ? (v as (typeof OWNER_STATES)[number]) : null;

/** A label as the hub stores it (hub v3.87: the owner's own tag beside the state), trimmed and lowercased, or null to clear it. */
export function parseProjectLabel(v: unknown): Valid<string | null> {
  if (v === null) return { ok: true, value: null };
  const label = typeof v === "string" ? v.trim().toLowerCase() : "";
  return LABEL_RE.test(label) ? { ok: true, value: label } : { ok: false, error: "label must be 1-24 of a-z, 0-9, space or -" };
}

/** The hub's section key: 1 to 40 of a-z, 0-9 and -. */
export const SECTION_KEY_RE = /^[a-z0-9-]{1,40}$/;

export function validateProject(b: Record<string, unknown>): Valid<ProjectInput> {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal, work or hub" };
  const title = text(b.title, 300);
  const proposal = text(b.proposal, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!title) return { ok: false, error: "title is required" };
  if (!proposal) return { ok: false, error: "proposal is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  if (b.repos !== undefined && !Array.isArray(b.repos)) return { ok: false, error: "repos must be up to 10 owner/name" };
  const repos = (b.repos ?? []).map(repoOf);
  if (repos.length > 10 || repos.some((r) => r === null)) return { ok: false, error: "repos must be up to 10 owner/name" };
  if (b.kind !== undefined && b.kind !== "coding" && b.kind !== "workspace") return { ok: false, error: "kind must be coding or workspace" };
  if (b.kind === "workspace" && repos.length) return { ok: false, error: "a workspace has no repos" };
  if (b.mode !== undefined && b.mode !== "classic" && b.mode !== "managed") return { ok: false, error: "mode must be classic or managed" };
  if (b.kind === "workspace" && b.mode === "managed") return { ok: false, error: "a workspace cannot be AI-managed" };
  const kind = b.kind === undefined ? {} : { kind: b.kind as ProjectKind };
  const mode = b.mode === undefined ? {} : { mode: b.mode as ProjectMode };
  return { ok: true, value: { lane: b.lane as Lane, title, proposal, ...kind, ...mode, repos: repos as string[], idempotency_key: key } };
}

export function validateProjectJob(b: Record<string, unknown>): Valid<ProjectJobInput> {
  const title = text(b.title, 300);
  const prompt = text(b.prompt, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!title) return { ok: false, error: "title is required" };
  if (!prompt) return { ok: false, error: "prompt is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  if (b.priority !== undefined && !isPriority(b.priority)) return { ok: false, error: PRIORITY_ERROR };
  const value = { title, prompt, idempotency_key: key, ...(b.priority === undefined ? {} : { priority: b.priority }) };
  if (b.repo === undefined || b.repo === "") return { ok: true, value };
  const repo = repoOf(b.repo);
  return repo ? { ok: true, value: { ...value, repo } } : { ok: false, error: "repo must be owner/name" };
}

/** The lane's cap and its project share of the week, from the last 7 days' cost and the lane's seven_day reading. */
async function capAndShare(c: PersonClient, lane: Lane): Promise<{ cap: number; share: WeeklyShare | null }> {
  const [settings, summary, windows] = await Promise.all([c.getSettings(), c.runSummary({ lane, days: 7 }), orMissing(c.getUsageWindows({ lane }))]);
  const cap = settings[capKey(lane)] ?? DEFAULT_CAP;
  return { cap, share: weeklyShare(summary, cap, laneWeekly(windows, lane, Date.now() / 1000)) };
}

export type Subjob = { id: string; title: string; state: JobState; estimate: Estimate | null | undefined };
export type SubjobGroup = { label: string; jobs: Subjob[] };
export type LaneProjects = {
  lane: Lane; projects: ProjectSummary[]; cap: number; share: WeeklyShare | null; subjobs: Record<string, SubjobGroup[]>;
  /** The next section's title and the running job count, for the projects loaded in full. */
  next: Record<string, string>; running: Record<string, number>;
};

// shortcut: subjobs, next step and running count show for the first 10 active or paused projects (one hub read each); raise it when a lane runs more.
const MAX_SUBJOB_PROJECTS = 10;

/** A project's jobs (not plan; closed ones too, the page hides them) under their section's title; the rest under "Project jobs". */
function subjobGroups(p: Project): SubjobGroup[] {
  const groups = new Map<string, Subjob[]>();
  for (const j of p.jobs) {
    if (j.project_role === "plan") continue;
    const label = p.sections.find((s) => s.job?.id === j.id)?.title ?? "Project jobs";
    groups.set(label, [...(groups.get(label) ?? []), { id: j.id, title: j.title, state: j.state, estimate: j.estimate }]);
  }
  return [...groups].map(([label, jobs]) => ({ label, jobs }));
}

export async function fetchLaneProjects(c: PersonClient, lane: Lane): Promise<LaneProjects> {
  const [projects, cs] = await Promise.all([c.listProjects({ lane }), capAndShare(c, lane)]);
  const open = projects.filter((p) => p.state === "active" || p.state === "paused").slice(0, MAX_SUBJOB_PROJECTS);
  const loaded = await Promise.allSettled(open.map((p) => c.getProject(p.id)));
  const subjobs: Record<string, SubjobGroup[]> = {};
  const next: Record<string, string> = {};
  const running: Record<string, number> = {};
  loaded.forEach((r, i) => {
    const id = open[i].id;
    if (r.status === "rejected") return console.error(`project ${id}: subjobs not loaded`, r.reason);
    subjobs[id] = subjobGroups(r.value);
    running[id] = runningJobs(r.value).length;
    const s = nextSection(r.value.sections);
    if (s) next[id] = s.title;
  });
  return { lane, projects, ...cs, subjobs, next, running };
}

/** `schedules` is null when the hub failed to list them; the rest of the page still loads. */
export type ProjectPage = { project: Project; cap: number; share: WeeklyShare | null; schedules: ProjectSchedule[] | null };
export async function fetchProjectPage(c: PersonClient, id: string, send: HubSend): Promise<ProjectPage> {
  const schedulesRead = loadSchedules(send, id).catch((e: unknown) => {
    console.error(`project ${id}: schedules not loaded`, e);
    return null;
  });
  const [project, schedules] = await Promise.all([c.getProject(id), schedulesRead]);
  return { project, schedules, ...(await capAndShare(c, project.lane)) };
}
