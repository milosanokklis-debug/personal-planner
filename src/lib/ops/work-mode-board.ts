import type { Drive, FlagKind, Lane, Priority, Project, ProjectState, ProjectSummary, Question } from "@ops-hub/client";
import { type Attachment, splitImages } from "@/lib/attachments/shared";
import type { Job, JobState } from "./job-state";
import { activeFlags, canApprove, flagHref } from "./board";
import { estimateOf, type Estimate } from "./estimate";
import { loadEtas, type Etas } from "./etas";
import { withHub, type HubResult, type PersonClient } from "./hub";
import { gatedJobs } from "./jobs-gate";
import { safeHref } from "./labels";
import { waitsForReview } from "./plan-approval";
import { labelShown, type LabelFilter } from "./project-labels";
import { jobCounter } from "./projects-shape";
import { isClosed, isUpdateNotice, ownerQuestions, prUrlOf, projectRows, repoOrNone, type ProjectStatus } from "./work-mode-stats";

/** Work Mode's sidebar and views: one lane's repos and jobs, and one job in detail. Client-safe types. */
export type BoardJob = {
  id: string;
  title: string;
  repo: string;
  relatedRepos: string[];
  state: JobState;
  flags: FlagKind[];
  openQuestions: number;
  lastActivity: string | null;
  /** Hub v3.90: when the job was created; absent from an older hub. */
  createdAt?: string | null;
  agent?: string | null;
  /** Hub v3.32: the Qualifier's size bucket; null or absent when it gave none. */
  estimate?: Estimate | null;
  /** The newest progress entry, for the repo view. */
  lastProgress?: { text: string; at: string; step: number | null; of: number | null } | null;
};
export type BoardRepo = { repo: string; status: ProjectStatus; openQuestions: number; lastActivity: string | null; jobs: BoardJob[] };
/** A project in the sidebar (hub v3.27): its state, the owner's label (v3.87) and finished sections. */
export type BoardProject = { id: string; title: string; state: ProjectState; drive: Drive; label: string | null; done: number; total: number; unit: "jobs" | "sections" };
export type LaneBoard = { lane: Lane; repos: BoardRepo[]; projects: BoardProject[]; /** Of every open job and project of the lane, also those the label filter hides. */ etas?: Etas };

type Images = { imageIds?: string[]; images?: Attachment[] };
const textAndImages = (raw: string) => {
  const { text, ids } = splitImages(raw);
  return { text, ...(ids.length ? { imageIds: ids } : {}) };
};

export type JobView = {
  id: string;
  lane: Lane;
  repo: string;
  title: string;
  state: JobState;
  prompt: string;
  brief: string | null;
  /** The Qualifier's handoff markdown; null before the first one. */
  handoff?: string | null;
  /** Hub v3.63: when the handoff was last stored; null on an older hub. */
  handoffAt?: string | null;
  note: string | null;
  prUrls: string[];
  /** Hub v3.103; null from an older hub. */
  priority: Priority | null;
  lastActivity: string | null;
  step: { step: number; of: number } | null;
  progress: ({ id: string; at: string; actor: string; text: string; issueUrl: string | null; prUrl: string | null; step: number | null; of: number | null } & Images)[];
  /** `href`: where the owner finishes what the flag asks for. */
  flags: { kind: FlagKind; reason: string; setAt: string; href?: string }[];
  questions: (Pick<Question, "id" | "text" | "asked_at" | "answer" | "answered_at" | "answered_by" | "audience"> & Images)[];
  actions: { submit: boolean; approve: boolean; reject: boolean; cancel: boolean };
  /** Hub v3.25; absent when the hub sends no drive (an older hub): no chat or drive then. */
  plan?: PlanView | null;
  /** Hub v3.32: the Qualifier's size bucket; null or absent when it gave none. */
  estimate?: Estimate | null;
  /** Hub v3.67: the stage agent the owner asked for; null when none. */
  requestedAgent?: string | null;
  /** Hub v3.30: a project's plan job while the project is planning with a section: the owner may start it. */
  startProject?: { projectId: string; /** Its start is the review on its board. */ managed?: boolean } | null;
};

/** A job's drive and what the owner may do with it now (hub v3.25). */
export type PlanView = {
  drive: Drive;
  /** The Qualifier chat is writable (draft to awaiting_approval); read-only later. */
  canChat: boolean;
  canChangeDrive: boolean;
};

/** The states in which the owner writes in the chat or changes the drive (hub v3.25). */
export const PLAN_OPEN_STATES: readonly JobState[] = ["draft", "qualifying", "needs_answers", "awaiting_approval"];

export function planView(j: Job): PlanView | null {
  if (j.drive !== "plan" && j.drive !== "auto") return null;
  const open = PLAN_OPEN_STATES.includes(j.state);
  return {
    drive: j.drive,
    canChat: j.drive === "plan" && open,
    canChangeDrive: open,
  };
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0) || 0;

const newestProgress = (j: Job) => [...(j.progress ?? [])].sort((a, b) => ms(b.at) - ms(a.at))[0];

const boardJob = (j: Job): BoardJob => {
  const p = newestProgress(j);
  return {
    id: j.id,
    title: j.title,
    repo: repoOrNone(j.repo),
    relatedRepos: j.related_repos ?? [],
    state: j.state,
    flags: activeFlags(j).map((f) => f.kind),
    openQuestions: ownerQuestions(j).length,
    lastActivity: j.last_activity_at ?? null,
    createdAt: (j as Job & { created_at?: string }).created_at ?? null,
    agent: j.agent ?? null,
    estimate: estimateOf(j),
    lastProgress: p ? { text: splitImages(p.text).text, at: p.at, step: p.step, of: p.of } : null,
  };
};

/** Newest created first (hub v3.90); an older hub sends no creation time, so newest activity decides, then the id. */
const newestFirst = (a: BoardJob, b: BoardJob) => ms(b.createdAt) - ms(a.createdAt) || ms(b.lastActivity) - ms(a.lastActivity) || a.id.localeCompare(b.id);

/**
 * The lane's repos (never merged with the other lane), newest activity first, each with its jobs newest created
 * first, and the lane's projects the label filter shows, newest change first.
 */
export function buildBoard(jobs: Job[], lane: Lane, projects: ProjectSummary[], labels: LabelFilter): LaneBoard {
  const inLane = jobs.filter((j) => j.lane === lane && !isUpdateNotice(j));
  return {
    lane,
    repos: projectRows(inLane, lane).map((r) => ({
      repo: r.repo,
      status: r.status,
      openQuestions: r.openQuestions,
      lastActivity: r.lastActivity,
      jobs: inLane.filter((j) => repoOrNone(j.repo) === r.repo).map(boardJob).sort(newestFirst),
    })),
    projects: projects.filter((p) => p.lane === lane && labelShown(p.label, labels)).sort((a, b) => ms(b.updated_at) - ms(a.updated_at))
      .map((p) => ({ id: p.id, title: p.title, state: p.state, drive: p.drive, label: p.label ?? null, ...jobCounter(p) })),
  };
}

/** Every open job of the lane, newest created first. */
export function liveJobs(board: LaneBoard): BoardJob[] {
  const seen = new Map<string, BoardJob>();
  for (const r of board.repos) for (const j of r.jobs) if (!isClosed(j)) seen.set(j.id, j);
  return [...seen.values()].sort(newestFirst);
}

export const loadLaneBoard = (lane: Lane, labels: LabelFilter): Promise<HubResult<LaneBoard>> => withHub((c) => fetchLaneBoard(c, lane, labels));

/** The jobs come from the shared /changes-gated read, so an answer or approval still shows at the next refresh. */
export async function fetchLaneBoard(c: PersonClient, lane: Lane, labels: LabelFilter): Promise<LaneBoard> {
  return (await readLane(c, lane, labels)).board;
}

/** The lane's board with its ETAs, and the job list it was built from. */
export async function readLane(c: PersonClient, lane: Lane, labels: LabelFilter): Promise<{ jobs: Job[]; board: LaneBoard }> {
  const [jobs, projects] = await Promise.all([gatedJobs(c), c.listProjects({ lane })]);
  const etas = await loadEtas(c, jobs, projects, (j) => j.lane === lane);
  return { jobs, board: { ...buildBoard(jobs, lane, projects, labels), etas } };
}

/** A job for the job view; a project's plan job also reads its project, for Start project. */
export async function loadJobView(c: PersonClient, id: string): Promise<JobView> {
  const j = await c.getJob(id);
  if (j.project_role !== "plan" || !j.project_id) return jobView(j);
  const project = await c.getProject(j.project_id).catch((e: unknown) => {
    console.warn(`job ${id}: project ${j.project_id} not read, Start project hidden: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  });
  return jobView(j, project);
}

export function jobView(j: Job, project: Project | null = null): JobView {
  const progress = [...(j.progress ?? [])].sort((a, b) => ms(b.at) - ms(a.at));
  const last = progress.find((p) => p.step != null && p.of != null);
  const open = !isClosed(j);
  const questions = [...(j.questions ?? [])].sort((a, b) => Number(a.answer !== null) - Number(b.answer !== null));
  return {
    id: j.id,
    lane: j.lane,
    repo: repoOrNone(j.repo),
    title: j.title,
    state: j.state,
    prompt: j.prompt,
    brief: j.brief ?? null,
    handoff: j.handoff || null,
    handoffAt: j.handoff_at ?? null,
    note: j.decision_note ?? j.note ?? null,
    prUrls: [...new Set([prUrlOf(j), ...(j.pr_urls ?? [])].map(safeHref))].filter((u) => u !== null),
    priority: j.priority ?? null,
    lastActivity: j.last_activity_at ?? null,
    step: last ? { step: last.step!, of: last.of! } : null,
    progress: progress.map((p) => ({
      id: p.id, at: p.at, actor: p.actor, ...textAndImages(p.text), issueUrl: safeHref(p.issue_url), prUrl: safeHref(p.pr_url), step: p.step, of: p.of,
    })),
    flags: activeFlags(j).map((f) => ({ kind: f.kind, reason: splitImages(f.reason).text, setAt: f.set_at, href: flagHref(j, f) ?? undefined })),
    questions: questions.map((q) => ({
      id: q.id, ...textAndImages(q.text), asked_at: q.asked_at, answer: q.answer, answered_at: q.answered_at, answered_by: q.answered_by ?? null, audience: q.audience ?? "owner",
    })),
    actions: { submit: j.state === "draft", approve: canApprove(j), reject: j.state === "awaiting_approval", cancel: open },
    plan: planView(j),
    requestedAgent: j.requested_agent ?? null,
    estimate: estimateOf(j),
    startProject: j.project_role === "plan" && project && project.id === j.project_id && project.state === "planning" && project.sections.length > 0
      ? { projectId: project.id, ...(waitsForReview(project) ? { managed: true } : {}) } : null,
  };
}
