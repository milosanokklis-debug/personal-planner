import type { Lane, TaskKind } from "@ops-hub/client";

/** Shared by server and client code: no Node imports here. */
export const TASK_KINDS: TaskKind[] = ["homework", "email", "application", "personal"];
export const LANES: Lane[] = ["personal", "work", "hub"];
/** A Canvas account label: the ops-pc `validLabel` rule, checked the same in the hub (v3.74), this API and the form. */
export const CANVAS_LABEL = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/;
export const KIND_LABEL: Record<TaskKind, string> = {
  homework: "Homework",
  email: "Email",
  application: "Applications",
  personal: "Personal",
};

/** Only http(s) links from hub data are rendered (task sources and PR links come from outside). */
export const safeHref = (u: string | null | undefined): string | null => (u && /^https?:\/\//i.test(u) ? u : null);

/** A due time for display, always in the planner's time zone so server and browser agree. */
export function formatDue(iso: string | null, tz = "America/New_York"): string {
  if (!iso) return "No due date";
  return new Date(iso).toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** A device is stale when its last heartbeat is more than 5 minutes old, or it never sent one. */
export const STALE_MS = 5 * 60_000;
export function deviceStale(d: { last_heartbeat: { at: string } | null }, now: number = Date.now()): boolean {
  const at = d.last_heartbeat ? Date.parse(d.last_heartbeat.at) : Number.NaN;
  return Number.isNaN(at) || now - at > STALE_MS;
}

/** CalItem source of "Plan my week" blocks in the calendar view. */
export const OPS_SOURCE = "ops-scheduler";
