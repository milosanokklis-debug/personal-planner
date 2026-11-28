import type { HubEvent, Job, JobState, Lane, Task, TaskKind, TaskStatus, UsageStateValue } from "@ops-hub/client";
import { TASK_KINDS } from "./labels";

/**
 * Work mode aggregation: pure functions of hub jobs, tasks, events, local usage samples and `now`. Client-safe (no
 * Node imports). Days are calendar days in the planner's time zone, so server and browser agree.
 */
export const TZ = "America/New_York";
const DAY_MS = 86_400_000;

export type UsageSample = { lane: Lane; state: UsageStateValue; sampled_at: string };

const dayFmt = new Map<string, Intl.DateTimeFormat>();
/** "YYYY-MM-DD" of an instant in the time zone. */
export function dayKey(t: string | number | Date, tz = TZ): string {
  let f = dayFmt.get(tz);
  if (!f) dayFmt.set(tz, (f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })));
  return f.format(new Date(t));
}

/** The last n day keys, oldest first, ending with today. Steps on the date itself, so DST never skips a day. */
export function lastDays(now: number, n: number, tz = TZ): string[] {
  const today = Date.parse(`${dayKey(now, tz)}T00:00:00Z`);
  return Array.from({ length: Math.max(0, n) }, (_, i) => new Date(today - (n - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : Number.NaN);

// ---- jobs ----

export const CLOSED_STATES: JobState[] = ["done", "failed", "dead"];
export const isClosed = (j: Pick<Job, "state">) => CLOSED_STATES.includes(j.state);

const firstPrEntry = (j: Job) =>
  [...(j.progress ?? [])].filter((p) => p.pr_url).sort((a, b) => ms(a.at) - ms(b.at))[0];

/** The job's PR link: the job's own, else the first one its progress posted. */
export const prUrlOf = (j: Job): string | null => j.pr_url ?? firstPrEntry(j)?.pr_url ?? null;

/** When the PR was opened: the first progress entry with a PR link, else the job's last activity. */
export function prOpenedAt(j: Job): string | null {
  if (!prUrlOf(j)) return null;
  return firstPrEntry(j)?.at ?? j.last_activity_at ?? null;
}
/** When it closed: a finished job with a PR, at its last activity. Inferred from the job, not GitHub. */
export function prClosedAt(j: Job): string | null {
  if (!prUrlOf(j) || !isClosed(j)) return null;
  return j.last_activity_at ?? prOpenedAt(j);
}

export type PrDay = { day: string; opened: number; closed: number };
export type PrStats = { series: PrDay[]; open: number; opened: number; closed: number };

/** PRs opened and closed per day over the last `days` days, and the PRs open now. */
export function prActivity(jobs: Job[], now: number, days = 30, tz = TZ): PrStats {
  const keys = lastDays(now, days, tz);
  const idx = new Map(keys.map((k, i) => [k, i]));
  const series = keys.map((day) => ({ day, opened: 0, closed: 0 }));
  let open = 0;
  for (const j of jobs) {
    if (!prUrlOf(j)) continue;
    const c = prClosedAt(j);
    if (!isClosed(j)) open++;
    const o = prOpenedAt(j);
    const oi = o ? idx.get(dayKey(o, tz)) : undefined;
    if (oi !== undefined) series[oi].opened++;
    const ci = c ? idx.get(dayKey(c, tz)) : undefined;
    if (ci !== undefined) series[ci].closed++;
  }
  return { series, open, opened: series.reduce((s, d) => s + d.opened, 0), closed: series.reduce((s, d) => s + d.closed, 0) };
}

export type Outcomes = { done: number; failed: number; inProgress: number; total: number; successRate: number | null };

/** Done vs failed (failed + dead); everything else is still in progress. The rate is of finished jobs, null when none. */
export function jobOutcomes(jobs: Job[]): Outcomes {
  let done = 0;
  let failed = 0;
  for (const j of jobs) {
    if (j.state === "done") done++;
    else if (j.state === "failed" || j.state === "dead") failed++;
  }
  const finished = done + failed;
  return { done, failed, inProgress: jobs.length - finished, total: jobs.length, successRate: finished ? done / finished : null };
}

/** Owner questions still waiting (older jobs have no audience; those are the owner's too). */
export const ownerQuestions = (j: Job) => (j.questions ?? []).filter((q) => q.answer === null && (q.audience ?? "owner") === "owner");

/** owner/repo; a part made only of dots ("..") is refused. */
export const REPO_RE = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/;
/** "owner/repo" <-> "owner~repo" for the URL segment. */
export const repoToSlug = (repo: string) => repo.replace("/", "~");
/** The project's page (its thread) in Work mode. */
export const projectHref = (repo: string) => `/ops/work-mode/work/${encodeURIComponent(repoToSlug(repo))}`;
export const slugToRepo = (slug: string) => {
  const r = decodeURIComponent(slug).replace("~", "/");
  return REPO_RE.test(r) ? r : null;
};

export type ProjectStatus = "needs_you" | "running" | "review" | "idle" | "done";
export type ProjectRow = {
  repo: string;
  lane: Lane;
  jobs: number;
  open: number;
  byState: Partial<Record<JobState, number>>;
  openQuestions: number;
  prs: { url: string; open: boolean }[];
  step: { step: number; of: number } | null;
  lastActivity: string | null;
  status: ProjectStatus;
  threadable: boolean;
};

const RUNNING: JobState[] = ["claimed", "running", "building", "qualifying", "approved", "ready"];
const WAITING: JobState[] = ["questions", "needs_answers", "awaiting_approval"];

/** Jobs grouped by repo, newest activity first. */
export function projectRows(jobs: Job[]): ProjectRow[] {
  const by = new Map<string, Job[]>();
  for (const j of jobs) by.set(j.repo, [...(by.get(j.repo) ?? []), j]);
  const rows = [...by.entries()].map(([repo, list]): ProjectRow => {
    const sorted = [...list].sort((a, b) => (ms(b.last_activity_at) || 0) - (ms(a.last_activity_at) || 0));
    const byState: Partial<Record<JobState, number>> = {};
    for (const j of list) byState[j.state] = (byState[j.state] ?? 0) + 1;
    const openQuestions = list.reduce((s, j) => s + ownerQuestions(j).length, 0);
    const steps = list.flatMap((j) => (j.progress ?? []).filter((p) => p.step != null && p.of != null && !isClosed(j)));
    const lastStep = steps.sort((a, b) => ms(b.at) - ms(a.at))[0];
    const open = list.filter((j) => !isClosed(j)).length;
    const status: ProjectStatus =
      openQuestions > 0 || list.some((j) => WAITING.includes(j.state)) ? "needs_you"
      : list.some((j) => j.state === "review") ? "review"
      : list.some((j) => RUNNING.includes(j.state)) ? "running"
      : open > 0 ? "idle"
      : "done";
    const last = sorted.find((j) => j.last_activity_at)?.last_activity_at ?? null;
    return {
      repo,
      lane: sorted[0].lane,
      jobs: list.length,
      open,
      byState,
      openQuestions,
      prs: list.flatMap((j) => {
        const url = prUrlOf(j);
        return url ? [{ url, open: !isClosed(j) }] : [];
      }),
      step: lastStep ? { step: lastStep.step!, of: lastStep.of! } : null,
      lastActivity: last,
      status,
      threadable: REPO_RE.test(repo),
    };
  });
  return rows.sort((a, b) => (ms(b.lastActivity) || 0) - (ms(a.lastActivity) || 0) || a.repo.localeCompare(b.repo));
}

// ---- events ----

export type ActivityDay = { day: string; jobs: number | null; tasks: number | null; total: number | null };

/**
 * Hub events per day (job.*, task.*, all) for the last `days` days. `coveredUntil` is set when the event window was
 * cut short (paging cap): days after it are unknown (null), not zero.
 */
export function eventActivity(events: HubEvent[], now: number, days = 84, coveredUntil: string | null = null, tz = TZ): ActivityDay[] {
  const keys = lastDays(now, days, tz);
  const limit = coveredUntil ? dayKey(coveredUntil, tz) : null;
  const out = keys.map((day): ActivityDay => (limit && day > limit ? { day, jobs: null, tasks: null, total: null } : { day, jobs: 0, tasks: 0, total: 0 }));
  const idx = new Map(keys.map((k, i) => [k, i]));
  for (const e of events) {
    const i = idx.get(dayKey(e.at, tz));
    if (i === undefined || out[i].total === null) continue;
    const d = out[i];
    d.total!++;
    if (e.type.startsWith("job.")) d.jobs!++;
    else if (e.type.startsWith("task.")) d.tasks!++;
  }
  return out;
}

/** A task marked done: a progress answer "done", or an update whose data says status done. */
export const isCompletion = (e: HubEvent) =>
  (e.type === "task.progress" && e.data?.answer === "done") || (e.type === "task.updated" && e.data?.status === "done");

export type DayValue = { day: string; value: number };

/** Tasks completed per day over the last `days` days. */
export function completionTrend(events: HubEvent[], now: number, days = 30, tz = TZ): DayValue[] {
  const keys = lastDays(now, days, tz);
  const idx = new Map(keys.map((k, i) => [k, i]));
  const out = keys.map((day) => ({ day, value: 0 }));
  const seen = new Set<string>();
  for (const e of events) {
    if (!isCompletion(e)) continue;
    const i = idx.get(dayKey(e.at, tz));
    // one completion per task per day
    if (i === undefined || seen.has(`${e.subject_id}|${out[i].day}`)) continue;
    seen.add(`${e.subject_id}|${out[i].day}`);
    out[i].value++;
  }
  return out;
}

// ---- tasks ----

const STATUS_ORDER: TaskStatus[] = ["open", "in_progress", "done", "dropped"];
export type Count<K extends string> = { key: K; count: number };

export function tasksByStatus(tasks: Task[]): Count<TaskStatus>[] {
  return STATUS_ORDER.map((key) => ({ key, count: tasks.filter((t) => t.status === key).length }));
}
export function tasksByKind(tasks: Task[]): Count<TaskKind>[] {
  return TASK_KINDS.map((key) => ({ key, count: tasks.filter((t) => t.kind === key).length }));
}
export function tasksByLane(tasks: Task[]): Count<Lane>[] {
  return (["work", "personal"] as Lane[]).map((key) => ({ key, count: tasks.filter((t) => t.lane === key).length }));
}

const isOpenTask = (t: Task) => t.status === "open" || t.status === "in_progress";

/** Open tasks due from now to `days` days ahead, soonest first. */
export function upcomingDeadlines(tasks: Task[], now: number, days = 14): Task[] {
  const end = now + days * DAY_MS;
  return tasks
    .filter((t) => isOpenTask(t) && t.due_at && ms(t.due_at) >= now && ms(t.due_at) <= end)
    .sort((a, b) => ms(a.due_at) - ms(b.due_at) || a.title.localeCompare(b.title));
}

/** Open tasks already past due. */
export const overdueTasks = (tasks: Task[], now: number) => tasks.filter((t) => isOpenTask(t) && t.due_at && ms(t.due_at) < now);

// ---- usage ----

export type UsageSegment = { from: string; to: string; state: UsageStateValue };
export type UsageLane = { lane: Lane; segments: UsageSegment[]; nearShare: number | null };
export type UsageSeries = { lanes: UsageLane[]; since: string | null; from: string; to: string };

/** ok / near_limit bands per lane over the last `days` days, from the local samples (each holds until the next). */
export function usageSeries(samples: UsageSample[], now: number, days = 7): UsageSeries {
  const from = now - days * DAY_MS;
  const sorted = [...samples].sort((a, b) => ms(a.sampled_at) - ms(b.sampled_at));
  const lanes = (["work", "personal"] as Lane[]).map((lane): UsageLane => {
    const mine = sorted.filter((s) => s.lane === lane && ms(s.sampled_at) <= now);
    const segments: UsageSegment[] = [];
    mine.forEach((s, i) => {
      const start = Math.max(ms(s.sampled_at), from);
      const end = i + 1 < mine.length ? ms(mine[i + 1].sampled_at) : now;
      if (end <= from || end <= start) return;
      const prev = segments.at(-1);
      if (prev && prev.state === s.state && ms(prev.to) === start) prev.to = new Date(end).toISOString();
      else segments.push({ from: new Date(start).toISOString(), to: new Date(end).toISOString(), state: s.state });
    });
    const total = segments.reduce((t, g) => t + ms(g.to) - ms(g.from), 0);
    const near = segments.filter((g) => g.state === "near_limit").reduce((t, g) => t + ms(g.to) - ms(g.from), 0);
    return { lane, segments, nearShare: total > 0 ? near / total : null };
  });
  return { lanes, since: sorted[0]?.sampled_at ?? null, from: new Date(from).toISOString(), to: new Date(now).toISOString() };
}
