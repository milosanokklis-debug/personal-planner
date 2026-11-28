import type { Flag, JobState, Lane, Task, TaskKind, TaskStatus, UsageState } from "@ops-hub/client";
import type { HubFailure } from "./hub";
import type { ActivityDay, Count, DayValue, OpsStats, Outcomes, PrStats, ProjectRow, UsageSeries } from "./work-mode-stats";

/** What the Work mode pages and GET /api/ops/work-mode get. Client-safe types only. A null block's hub call failed. */
export type JobLite = {
  id: string;
  lane: Lane;
  repo: string;
  title: string;
  state: JobState;
  pr_url: string | null;
  last_activity_at: string | null;
  step: { step: number; of: number } | null;
  flags: Pick<Flag, "kind" | "reason">[];
};
export type OwnerQuestion = { id: string; text: string; asked_at: string; job_id: string; job_title: string; repo: string };
export type TaskLite = Pick<Task, "id" | "lane" | "kind" | "title" | "due_at" | "status" | "important"> & { url: string | null };

export type Failure = HubFailure["reason"];

export type WorkModeView = {
  now: string;
  lane: Lane | null;
  conciergeConfigured: boolean;
  /** Why a block is null. */
  failed: Partial<Record<"jobs" | "tasks" | "events" | "usage", Failure>>;
  stats: { openJobs: number | null; openPrs: number | null; pendingQuestions: number | null; dueIn7: number | null; doneThisWeek: number | null };
  jobs: JobLite[] | null;
  projects: ProjectRow[] | null;
  questions: OwnerQuestion[] | null;
  prs: PrStats | null;
  outcomes: Outcomes | null;
  /** The statistics strip (jobs per state, build time, PR pass rate, flags, last 7 days). */
  ops: OpsStats | null;
  tasks: TaskLite[] | null;
  byStatus: Count<TaskStatus>[] | null;
  byKind: Count<TaskKind>[] | null;
  byLane: Count<Lane>[] | null;
  deadlines: TaskLite[] | null;
  activity: ActivityDay[] | null;
  /** Set when the event window was cut short: days after it are unknown. */
  activityCoveredUntil: string | null;
  completion: DayValue[] | null;
  usage: { current: UsageState[] | null; series: UsageSeries };
};
