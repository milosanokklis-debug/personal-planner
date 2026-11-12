import type { Db } from "@/lib/db";
import type { RunPlanner, RunSync, SchedulerUser } from "./contracts";

export type RunDeps = { runSync: RunSync; runPlanner: RunPlanner; db: Db; now: () => Date };

export async function runForUser(
  _user: SchedulerUser,
  _trigger: "cron" | "manual",
  _deps?: Partial<RunDeps>,
): Promise<string> {
  return "";
}

export async function runForAllUsers(_trigger: "cron" | "manual"): Promise<void> {}
