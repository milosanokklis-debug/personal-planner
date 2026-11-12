import type { Db } from "@/lib/db";

export type SchedulerUser = { id: string; email: string };

export type RunContext = {
  runId: string;
  trigger: "cron" | "manual";
  now: Date;
  db: Db;
};

export type SyncResult = { status: "ok" | "skipped" | "error"; summary?: Record<string, unknown> };
export type PlannerResult = { status: "ok" | "skipped" | "error"; summary?: Record<string, unknown> };

/**
 * Sync one user's external data. Must be idempotent, must not throw for expected
 * failures (return status 'error'), finish within a few minutes, and never touch
 * other users' rows.
 */
export type RunSync = (user: SchedulerUser, ctx: RunContext) => Promise<SyncResult>;

/**
 * Plan one user's schedule. Must be idempotent, must not throw for expected
 * failures (return status 'error'), finish within a few minutes, and never touch
 * other users' rows.
 */
export type RunPlanner = (user: SchedulerUser, ctx: RunContext) => Promise<PlannerResult>;
