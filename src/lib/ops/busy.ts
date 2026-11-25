import type { Db } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import { OPS_SOURCE } from "./labels";
import type { Span } from "./schedule";

/**
 * Busy time for the scheduler: what the calendar shows on its plan layer (declined, cancelled, noise and excluded
 * calendars are already left out there) plus the planner's own sessions. All-day items and the scheduler's own
 * blocks are not busy.
 */
export function busyFor(db: Db, userId: string, fromISO: string, toISO: string): Span[] {
  return [
    ...loadCalendarItems(db, userId, fromISO, toISO, "plan")
      .filter((it) => !it.allDay && it.source !== OPS_SOURCE)
      .map((it) => ({ start: it.start, end: it.end })),
    ...approvedEvents(db, userId, fromISO, toISO).map((e) => ({ start: e.start, end: e.end })),
  ];
}

/** Events the planner put on the Planner calendar from approved proposals (that calendar is not imported). */
export function approvedEvents(db: Db, userId: string, fromISO: string, toISO: string): { start: string; end: string; title: string }[] {
  return db
    .prepare(`SELECT start_at AS start, end_at AS "end", coalesce(title,'') AS title FROM ops_applied_proposals
      WHERE user_id=? AND outcome='created' AND start_at IS NOT NULL AND start_at < ? AND end_at > ? ORDER BY start_at`)
    .all(userId, toISO, fromISO) as { start: string; end: string; title: string }[];
}
