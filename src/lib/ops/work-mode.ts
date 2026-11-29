import type { HubEvent, Job, Lane, Task, UsageState } from "@ops-hub/client";
import type { Db } from "@/lib/db";
import { conciergeConfigured } from "./concierge";
import { withHub, type HubResult } from "./hub";
import { safeHref } from "./labels";
import { filterByLane } from "./lane";
import { listUsageSamples } from "./usage-samples";
import type { JobLite, OwnerQuestion, TaskLite, WorkModeView } from "./work-mode-shape";
import {
  completionTrend, eventActivity, isClosed, jobOutcomes, opsStats, ownerQuestions, prActivity, prUrlOf, projectRows, tasksByKind,
  tasksByLane, tasksByStatus, upcomingDeadlines, usageSeries,
} from "./work-mode-stats";

const DAY_MS = 86_400_000;
const EVENT_DAYS = 84; // 12 weeks for the heatmap
const MAX_EVENT_PAGES = 5; // the hub returns at most 1000 events a call, oldest first
const TTL_MS = 30_000;

type Events = { items: HubEvent[]; coveredUntil: string | null };
type Raw = { jobs: HubResult<Job[]>; tasks: HubResult<Task[]>; events: HubResult<Events>; usage: HubResult<UsageState[]> };

/** Every task, all four statuses (for the status chart and to place completions in a lane). */
const loadTasks = () =>
  withHub(async (c) => (await Promise.all((["open", "in_progress", "done", "dropped"] as const).map((status) => c.listTasks({ status })))).flat());

/** The last 12 weeks of events, paged like activity.ts. A full last page means the window was cut short. */
const loadEvents = (now: number) =>
  withHub(async (c): Promise<Events> => {
    let since = new Date(now - EVENT_DAYS * DAY_MS).toISOString();
    const items: HubEvent[] = [];
    for (let i = 0; i < MAX_EVENT_PAGES; i++) {
      const page = await c.listEvents({ since });
      items.push(...page);
      if (page.length < 1000) return { items, coveredUntil: null };
      since = String(page.at(-1)!.id);
    }
    return { items, coveredUntil: items.at(-1)?.at ?? null };
  });

// One hub round per 30 s at most, shared by the page and the API, so moving around the section stays fast.
const g = globalThis as unknown as { __workModeCache?: { at: number; raw: Promise<Raw> } | null };

/** Each block is its own hub call: one failing leaves the others. */
function loadRaw(now: number): Promise<Raw> {
  const hit = g.__workModeCache;
  if (hit && now - hit.at < TTL_MS && now >= hit.at) return hit.raw;
  const raw = Promise.all([withHub((c) => c.listJobs()), loadTasks(), loadEvents(now), withHub((c) => c.getUsage())]).then(
    ([jobs, tasks, events, usage]) => ({ jobs, tasks, events, usage }),
  );
  g.__workModeCache = { at: now, raw };
  raw.catch(() => (g.__workModeCache = null));
  return raw;
}

export const resetWorkModeCache = () => {
  g.__workModeCache = null;
};

const lastStep = (j: Job) =>
  [...(j.progress ?? [])].filter((p) => p.step != null && p.of != null).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0];

const liteJob = (j: Job): JobLite => {
  const s = lastStep(j);
  return {
    id: j.id, lane: j.lane, repo: j.repo, title: j.title, state: j.state, pr_url: safeHref(prUrlOf(j)), last_activity_at: j.last_activity_at ?? null,
    step: s ? { step: s.step!, of: s.of! } : null,
    flags: (j.flags ?? []).filter((f) => f.cleared_at === null).map((f) => ({ kind: f.kind, reason: f.reason })),
  };
};
const liteTask = (t: Task): TaskLite => ({ id: t.id, lane: t.lane, kind: t.kind, title: t.title, due_at: t.due_at, status: t.status, important: t.important, url: safeHref(t.url) });
const isOpenTask = (t: Task) => t.status === "open" || t.status === "in_progress";

/**
 * The Work mode data. Jobs are coding projects of either lane and are never filtered; `lane` filters the tasks and
 * the task charts. A failed hub call leaves its block null (with the reason in `failed`), never an error.
 */
export async function loadWorkMode(db: Db, lane: Lane | null, now = Date.now()): Promise<WorkModeView> {
  const raw = await loadRaw(now);
  const failed: WorkModeView["failed"] = {};
  for (const k of ["jobs", "tasks", "events", "usage"] as const) {
    const r = raw[k];
    if (!r.ok) failed[k] = r.reason;
  }
  const jobs = raw.jobs.ok ? raw.jobs.value : null;
  const allTasks = raw.tasks.ok ? raw.tasks.value : null;
  const tasks = allTasks ? filterByLane(allTasks, lane) : null;
  const openTasks = tasks?.filter(isOpenTask) ?? null;
  const events = raw.events.ok ? raw.events.value : null;

  // Completions in this lane: a completion event's task is looked up in the task list (events carry no lane).
  const laneOf = new Map((allTasks ?? []).map((t) => [t.id, t.lane]));
  // With a lane but no task list the lane of a completion is unknown: no series rather than zeros.
  const completionEvents = events && (!lane || allTasks) ? events.items.filter((e) => !lane || laneOf.get(e.subject_id) === lane) : null;
  const completion = completionEvents ? completionTrend(completionEvents, now, 30) : null;

  const questions: OwnerQuestion[] | null = jobs
    ? jobs.flatMap((j) => ownerQuestions(j).map((q) => ({ id: q.id, text: q.text, asked_at: q.asked_at, job_id: j.id, job_title: j.title, repo: j.repo })))
    : null;
  const prs = jobs ? prActivity(jobs, now, 30) : null;
  const weekAhead = now + 7 * DAY_MS;

  return {
    now: new Date(now).toISOString(),
    lane,
    conciergeConfigured: conciergeConfigured(lane ?? undefined),
    failed,
    stats: {
      openJobs: jobs ? jobs.filter((j) => !isClosed(j)).length : null,
      openPrs: prs ? prs.open : null,
      pendingQuestions: questions ? questions.length : null,
      dueIn7: openTasks ? openTasks.filter((t) => t.due_at && Date.parse(t.due_at) >= now && Date.parse(t.due_at) <= weekAhead).length : null,
      doneThisWeek: completion ? completion.slice(-7).reduce((s, d) => s + d.value, 0) : null,
    },
    jobs: jobs ? jobs.map(liteJob) : null,
    projects: jobs ? projectRows(jobs).map((p) => ({ ...p, prs: p.prs.filter((x) => safeHref(x.url)) })) : null,
    questions,
    prs,
    outcomes: jobs ? jobOutcomes(jobs) : null,
    ops: jobs ? opsStats(jobs, now) : null,
    tasks: openTasks ? openTasks.map(liteTask) : null,
    byStatus: tasks ? tasksByStatus(tasks) : null,
    byKind: openTasks ? tasksByKind(openTasks) : null,
    byLane: allTasks ? tasksByLane(allTasks.filter(isOpenTask)) : null,
    deadlines: openTasks ? upcomingDeadlines(openTasks, now, 14).map(liteTask) : null,
    activity: events ? eventActivity(events.items, now, EVENT_DAYS, events.coveredUntil) : null,
    activityCoveredUntil: events?.coveredUntil ?? null,
    completion,
    usage: {
      current: raw.usage.ok ? raw.usage.value : null,
      series: usageSeries(listUsageSamples(db, new Date(now - 7 * DAY_MS)), now, 7),
    },
  };
}
