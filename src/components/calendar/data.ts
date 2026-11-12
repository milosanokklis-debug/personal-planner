import type { Db } from "@/lib/db";
import type { CalItem } from "@/components/calendar/layout";

type Row = { id: string; title: string | null; start: string; end: string; all_day?: number; status?: string };

export function loadCalendarItems(db: Db, userId: string, fromISO: string, toISO: string): CalItem[] {
  const events = db
    .prepare(`SELECT id, title, "start", "end", all_day FROM events WHERE user_id = ? AND "start" < ? AND "end" > ?`)
    .all(userId, toISO, fromISO) as Row[];
  const sessions = db
    .prepare(`SELECT id, title, "start", "end", status FROM planned_sessions WHERE user_id = ? AND "start" < ? AND "end" > ?`)
    .all(userId, toISO, fromISO) as Row[];
  const out: CalItem[] = [
    ...events.map((r): CalItem => ({
      id: r.id, kind: "event", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: !!r.all_day,
    })),
    ...sessions.map((r): CalItem => ({
      id: r.id, kind: "session", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: false, status: r.status,
    })),
  ];
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
