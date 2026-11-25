import type { Lane, TaskKind } from "@ops-hub/client";

/** Shared by server and client code: no Node imports here. */
export const TASK_KINDS: TaskKind[] = ["homework", "email", "application", "personal"];
export const LANES: Lane[] = ["personal", "work"];
export const KIND_LABEL: Record<TaskKind, string> = {
  homework: "Homework",
  email: "Email",
  application: "Applications",
  personal: "Personal",
};

/** A due time for display, always in the planner's time zone so server and browser agree. */
export function formatDue(iso: string | null, tz = "America/New_York"): string {
  if (!iso) return "No due date";
  return new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
