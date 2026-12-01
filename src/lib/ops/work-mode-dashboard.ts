import type { Lane } from "@ops-hub/client";
import type { Job, JobState } from "./job-state";
import { activeFlags } from "./board";
import { JOB_STATE_ORDER, RUNNING, isClosed, opsStats, ownerQuestions, projectRows, type OpsStats, type ProjectStatus } from "./work-mode-stats";

/** The Work Mode home: one lane's statistics, active repos and the jobs that need the owner. Pure and client-safe. */
export type DashboardStats = {
  total: number;
  open: number;
  needsYou: number;
  running: number;
  review: number;
  /** Open jobs with an active helpmee / devops flag. */
  helpmee: number;
  devops: number;
  passRate: OpsStats["passRate"];
  buildTimeMs: number | null;
  last7: { done: number; failed: number; prs: number };
};
export type DashboardRepo = {
  repo: string;
  status: ProjectStatus;
  jobs: number;
  open: number;
  openQuestions: number;
  lastActivity: string | null;
  /** Only the states that have a job, in lifecycle order. */
  byState: { state: JobState; count: number }[];
};
export type NeedsYouAction = "Help" | "Approve or reject" | "Answer";
export type NeedsYouJob = { id: string; title: string; repo: string; state: JobState; reasons: string[]; action: NeedsYouAction; lastActivity: string | null };
export type LaneDashboard = { lane: Lane; stats: DashboardStats; repos: DashboardRepo[]; needsYou: NeedsYouJob[] };

const ASKING: JobState[] = ["needs_answers", "questions"];
const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0) || 0;
const flagged = (j: Job, kind: string) => activeFlags(j).some((f) => f.kind === kind);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Why an open job needs the owner, or null when it does not. */
function needsYou(j: Job): { job: NeedsYouJob; rank: number } | null {
  const helpmee = flagged(j, "helpmee");
  const questions = ownerQuestions(j).length;
  const reasons = [
    ...(helpmee ? ["HELPMEE"] : []),
    ...(j.state === "awaiting_approval" ? ["awaiting approval"] : []),
    ...(ASKING.includes(j.state) ? [j.state.replaceAll("_", " ")] : []),
    ...(flagged(j, "question") ? ["question flag"] : []),
    ...(questions ? [plural(questions, "open question")] : []),
  ];
  if (!reasons.length) return null;
  const rank = helpmee ? 0 : j.state === "awaiting_approval" ? 1 : 2;
  const action: NeedsYouAction = helpmee ? "Help" : j.state === "awaiting_approval" ? "Approve or reject" : "Answer";
  return { job: { id: j.id, title: j.title, repo: j.repo, state: j.state, reasons, action, lastActivity: j.last_activity_at ?? null }, rank };
}

/** Everything is filtered to `lane` first: a repo in both lanes shows only this lane's jobs and questions. */
export function buildDashboard(jobs: Job[], lane: Lane, now: number): LaneDashboard {
  const inLane = jobs.filter((j) => j.lane === lane);
  const open = inLane.filter((j) => !isClosed(j));
  const waiting = open
    .map(needsYou)
    .filter((n) => n !== null)
    .sort((a, b) => a.rank - b.rank || ms(b.job.lastActivity) - ms(a.job.lastActivity) || a.job.id.localeCompare(b.job.id))
    .map((n) => n.job);
  const ops = opsStats(inLane, now);
  return {
    lane,
    stats: {
      total: inLane.length,
      open: open.length,
      needsYou: waiting.length,
      running: open.filter((j) => RUNNING.includes(j.state)).length,
      review: open.filter((j) => j.state === "review").length,
      // Open jobs only: a finished job can keep a flag nobody cleared.
      helpmee: open.filter((j) => flagged(j, "helpmee")).length,
      devops: open.filter((j) => flagged(j, "devops")).length,
      passRate: ops.passRate,
      buildTimeMs: ops.buildTime.medianMs,
      last7: { done: ops.last7.done, failed: ops.last7.failed, prs: ops.last7.prs },
    },
    repos: projectRows(inLane, lane)
      .filter((r) => r.open > 0)
      .map((r) => ({
        repo: r.repo,
        status: r.status,
        jobs: r.jobs,
        open: r.open,
        openQuestions: r.openQuestions,
        lastActivity: r.lastActivity,
        byState: JOB_STATE_ORDER.filter((s) => r.byState[s]).map((state) => ({ state, count: r.byState[state]! })),
      })),
    needsYou: waiting,
  };
}
