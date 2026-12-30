import type { Priority } from "@ops-hub/client";
import type { HubSend } from "./hub";
import { isPriority, PRIORITY_ERROR } from "./priority";
import { orMissing } from "./work-mode-usage";
import { HUB_ZONE_LABEL } from "./zone";

/** Project schedules (hub v3.57): a daily or weekly run that adds one change job to the project; times are in the hub's zone. */
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
export type ProjectSchedule = {
  id: string; project_id: string; cadence: "daily" | "weekly"; at_hhmm: string; weekday: Weekday | null;
  title: string; prompt: string; next_run_at: string; ended_at: string | null;
  /** Hub v3.122, of each job it adds; absent from an older hub. */ priority?: Priority;
};
export type ScheduleInput = Partial<Pick<ProjectSchedule, "cadence" | "at_hhmm" | "weekday" | "title" | "prompt" | "priority">>;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

export const schedulesPath = (id: string, sid?: string) =>
  `/projects/${encodeURIComponent(id)}/schedules${sid === undefined ? "" : `/${encodeURIComponent(sid)}`}`;

/** A new schedule (`partial` false: every field, a weekday only and always for weekly) or a change (only the fields given). */
export function validateSchedule(b: Record<string, unknown>, partial: boolean): { ok: true; value: ScheduleInput } | { ok: false; error: string } {
  const has = (k: string) => !partial || b[k] !== undefined;
  const out: ScheduleInput = {};
  if (has("cadence")) {
    if (b.cadence !== "daily" && b.cadence !== "weekly") return { ok: false, error: "cadence must be daily or weekly" };
    out.cadence = b.cadence;
  }
  if (has("at_hhmm")) {
    if (typeof b.at_hhmm !== "string" || !HHMM.test(b.at_hhmm)) return { ok: false, error: `at_hhmm must be a time HH:MM (24 h, ${HUB_ZONE_LABEL})` };
    out.at_hhmm = b.at_hhmm;
  }
  if (b.weekday !== undefined && b.weekday !== null) {
    if (!WEEKDAYS.includes(b.weekday as Weekday)) return { ok: false, error: "weekday must be mon to sun" };
    if (out.cadence === "daily") return { ok: false, error: "weekday is only for a weekly schedule" };
    out.weekday = b.weekday as Weekday;
  } else if (!partial && out.cadence === "weekly") return { ok: false, error: "a weekly schedule needs a weekday" };
  for (const [k, max] of [["title", 1000], ["prompt", 100_000]] as const) {
    if (!has(k)) continue;
    const v = text(b[k], max);
    if (!v) return { ok: false, error: `${k} is required` };
    out[k] = v;
  }
  if (b.priority !== undefined) {
    if (!isPriority(b.priority)) return { ok: false, error: PRIORITY_ERROR };
    out.priority = b.priority;
  }
  return { ok: true, value: out };
}

/** The project's schedules, stopped ones too; none from a hub without them (404). */
export const loadSchedules = async (send: HubSend, id: string): Promise<ProjectSchedule[]> =>
  (await orMissing(send<ProjectSchedule[]>("GET", schedulesPath(id)))) ?? [];
