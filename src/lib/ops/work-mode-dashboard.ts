import type { Lane } from "@ops-hub/client";
import type { Job, JobState } from "./job-state";
import { activeFlags } from "./board";
import {
  JOB_STATE_ORDER, RUNNING, buildTime, dayKey, isClosed, isUpdateNotice, lastDays, opsStats, ownerQuestions, prOpenedAt, prUrlOf, projectRows, repoOrNone,
  type OpsStats, type ProjectStatus,
} from "./work-mode-stats";
import { DEFAULT_ZONE } from "./zone";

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
/**
 * One day of the lane, at the end of that day (New York). Inferred from the jobs as they are now: the hub keeps no state
 * history, so a job starts at its first dated entry, closes at its last activity, and holds its current state from its
 * last activity on (before that its state is unknown: counted in `open` only).
 */
export type DashboardDay = {
  day: string;
  open: number;
  needsYou: number;
  running: number;
  review: number;
  done: number;
  failed: number;
  prs: number;
  /** Done in the 7 days ending this day. */
  done7: number;
  /** Of the PR jobs closed by this day; null when none. */
  passRate: number | null;
  /** Median build time of the jobs whose PR opened by this day (approx.). */
  buildTimeMs: number | null;
  /** Jobs open with a known state, and jobs closed this day, by state. */
  byState: Partial<Record<JobState, number>>;
  /** Dated entries (progress, questions, flags, last activity) per repo. */
  repos: Partial<Record<string, number>>;
};
export const SERIES_DAYS = 14;
export type LaneDashboard = { lane: Lane; stats: DashboardStats; repos: DashboardRepo[]; needsYou: NeedsYouJob[]; series: DashboardDay[] };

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
  return { job: { id: j.id, title: j.title, repo: repoOrNone(j.repo), state: j.state, reasons, action, lastActivity: j.last_activity_at ?? null }, rank };
}

const asking = (s: JobState) => s === "awaiting_approval" || ASKING.includes(s);
/** Open at the end of `day`: an open question, an active flag set, a cleared one cleared after. */
const openOn = (from: string | null, to: string | null, day: string) => from !== null && from <= day && (to === null || to > day);

/** The lane's last `SERIES_DAYS` days, oldest first, today last; today's figures equal the stats. */
function series(jobs: Job[], now: number, zone: string): DashboardDay[] {
  const dk = (iso: string | null | undefined) => (iso ? dayKey(iso, zone) : null);
  const keys = lastDays(now, SERIES_DAYS + 6, zone);
  const today = keys.at(-1)!;
  const facts = jobs.map((j) => {
    const dated = [
      ...(j.progress ?? []).map((p) => p.at),
      ...(j.questions ?? []).flatMap((q) => [q.asked_at, q.answered_at]),
      ...(j.flags ?? []).flatMap((f) => [f.set_at, f.cleared_at]),
      j.last_activity_at,
    ].filter((t): t is string => !!t);
    const days = [...new Set(dated)].map((t) => dayKey(t, zone));
    const last = dk(j.last_activity_at);
    return {
      j,
      days,
      start: days.length ? days.reduce((a, b) => (a < b ? a : b)) : today,
      closed: isClosed(j) ? (last ?? today) : null,
      known: last ?? today,
      pr: dk(prOpenedAt(j)),
      ownerQs: (j.questions ?? []).filter((q) => (q.audience ?? "owner") === "owner").map((q) => ({ from: dk(q.asked_at), to: dk(q.answered_at) })),
      flags: (j.flags ?? []).filter((f) => f.kind === "helpmee" || f.kind === "question").map((f) => ({ from: dk(f.set_at), to: dk(f.cleared_at) })),
    };
  });
  const doneOn = (day: string) => facts.filter((f) => f.closed === day && f.j.state === "done").length;
  return keys.slice(6).map((day, i): DashboardDay => {
    const alive = facts.filter((f) => f.start <= day && (f.closed === null || f.closed > day));
    const knownState = alive.filter((f) => f.known <= day);
    const closedToday = facts.filter((f) => f.closed === day);
    const byState: Partial<Record<JobState, number>> = {};
    for (const f of [...knownState, ...closedToday]) byState[f.j.state] = (byState[f.j.state] ?? 0) + 1;
    const prClosed = facts.filter((f) => f.closed !== null && f.closed <= day && f.j.state !== "cancelled" && prUrlOf(f.j));
    const repos: Record<string, number> = {};
    for (const f of facts) for (const d of f.days) if (d === day) repos[repoOrNone(f.j.repo)] = (repos[repoOrNone(f.j.repo)] ?? 0) + 1;
    return {
      day,
      open: alive.length,
      needsYou: alive.filter((f) =>
        f.ownerQs.some((q) => openOn(q.from, q.to, day)) || f.flags.some((g) => openOn(g.from, g.to, day)) || (f.known <= day && asking(f.j.state))).length,
      running: knownState.filter((f) => RUNNING.includes(f.j.state)).length,
      review: knownState.filter((f) => f.j.state === "review").length,
      done: doneOn(day),
      failed: closedToday.filter((f) => f.j.state === "failed" || f.j.state === "dead").length,
      prs: facts.filter((f) => f.pr === day).length,
      done7: keys.slice(i, i + 7).reduce((n, d) => n + doneOn(d), 0),
      passRate: prClosed.length ? prClosed.filter((f) => f.j.state === "done").length / prClosed.length : null,
      buildTimeMs: buildTime(facts.filter((f) => f.pr !== null && f.pr <= day).map((f) => f.j)).medianMs,
      byState,
      repos,
    };
  });
}

/** Everything is filtered to `lane` first: a repo in both lanes shows only this lane's jobs and questions. */
export function buildDashboard(jobs: Job[], lane: Lane, now: number, zone = DEFAULT_ZONE): LaneDashboard {
  const inLane = jobs.filter((j) => j.lane === lane && !isUpdateNotice(j));
  const open = inLane.filter((j) => !isClosed(j));
  const waiting = open
    .map(needsYou)
    .filter((n) => n !== null)
    .sort((a, b) => a.rank - b.rank || ms(b.job.lastActivity) - ms(a.job.lastActivity) || a.job.id.localeCompare(b.job.id))
    .map((n) => n.job);
  const ops = opsStats(inLane, now, zone);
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
    series: series(inLane, now, zone),
  };
}
