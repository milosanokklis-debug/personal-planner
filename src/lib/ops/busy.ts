import type { Db } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import type { Span } from "./schedule";

/**
 * Busy time for the scheduler: what the calendar shows on its plan layer (declined, cancelled, noise and excluded
 * calendars are already left out there) plus the planner's own sessions. All-day items and the scheduler's own
 * blocks are not busy.
 */
export function busyFor(db: Db, userId: string, fromISO: string, toISO: string): Span[] {
  return loadCalendarItems(db, userId, fromISO, toISO, "plan")
    .filter((it) => !it.allDay && it.source !== OPS_SOURCE)
    .map((it) => ({ start: it.start, end: it.end }));
}

/** CalItem source of scheduler blocks in the calendar view. */
export const OPS_SOURCE = "ops-scheduler";
