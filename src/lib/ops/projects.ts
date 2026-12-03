import type { Lane, Project, ProjectInput, ProjectJobInput, ProjectState, ProjectSummary } from "@ops-hub/client";
import type { PersonClient } from "./hub";
import { LANES } from "./labels";
import { DEFAULT_CAP, capKey, weeklyShare, type WeeklyShare } from "./projects-shape";
import { REPO_RE } from "./work-mode-stats";

/** Server-side project helpers: request checks for the routes (hub v3.27) and the page loaders. */
type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);
const repoOf = (v: unknown) => (typeof v === "string" && v.length <= 200 && REPO_RE.test(v) ? v : null);

/** The states the owner sets; planning and done are the hub's own. */
export const OWNER_STATES = ["active", "paused", "archived"] as const satisfies readonly ProjectState[];
export const parseOwnerState = (v: unknown) => (OWNER_STATES as readonly unknown[]).includes(v) ? (v as (typeof OWNER_STATES)[number]) : null;

/** The hub's section key: 1 to 40 of a-z, 0-9 and -. */
export const SECTION_KEY_RE = /^[a-z0-9-]{1,40}$/;

export function validateProject(b: Record<string, unknown>): Valid<ProjectInput> {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal or work" };
  const title = text(b.title, 300);
  const proposal = text(b.proposal, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!title) return { ok: false, error: "title is required" };
  if (!proposal) return { ok: false, error: "proposal is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  const repos = Array.isArray(b.repos) ? b.repos.map(repoOf) : [];
  if (repos.length < 1 || repos.length > 10 || repos.some((r) => r === null)) return { ok: false, error: "repos must be 1 to 10 owner/name" };
  return { ok: true, value: { lane: b.lane as Lane, title, proposal, repos: repos as string[], idempotency_key: key } };
}

export function validateProjectJob(b: Record<string, unknown>): Valid<ProjectJobInput> {
  const title = text(b.title, 300);
  const prompt = text(b.prompt, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!title) return { ok: false, error: "title is required" };
  if (!prompt) return { ok: false, error: "prompt is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  if (b.repo === undefined || b.repo === "") return { ok: true, value: { title, prompt, idempotency_key: key } };
  const repo = repoOf(b.repo);
  return repo ? { ok: true, value: { title, prompt, repo, idempotency_key: key } } : { ok: false, error: "repo must be owner/name" };
}

/** The lane's cap and its project share of the last 7 days' cost. */
async function capAndShare(c: PersonClient, lane: Lane): Promise<{ cap: number; share: WeeklyShare | null }> {
  const [settings, summary] = await Promise.all([c.getSettings(), c.runSummary({ lane, days: 7 })]);
  const cap = settings[capKey(lane)] ?? DEFAULT_CAP;
  return { cap, share: weeklyShare(summary, cap) };
}

export type LaneProjects = { lane: Lane; projects: ProjectSummary[]; cap: number; share: WeeklyShare | null };
export async function fetchLaneProjects(c: PersonClient, lane: Lane): Promise<LaneProjects> {
  const [projects, cs] = await Promise.all([c.listProjects({ lane }), capAndShare(c, lane)]);
  return { lane, projects, ...cs };
}

export type ProjectPage = { project: Project; cap: number; share: WeeklyShare | null };
export async function fetchProjectPage(c: PersonClient, id: string): Promise<ProjectPage> {
  const project = await c.getProject(id);
  return { project, ...(await capAndShare(c, project.lane)) };
}
