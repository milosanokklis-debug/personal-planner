import type { Db } from "@/lib/db";
import type { CalItem } from "@/components/calendar/layout";
import { eventLink } from "@/lib/planner/links";

type Row = { id: string; title: string | null; start: string; end: string; all_day?: number; status?: string };
type EventRow = Row & {
  kind: string | null; source: string; calendar_id: string | null; calendar_name: string | null;
  location: string | null; raw: string | null;
};

export function loadCalendarItems(db: Db, userId: string, fromISO: string, toISO: string): CalItem[] {
  const events = db
    .prepare(
      `SELECT e.id, e.title, e."start", e."end", e.all_day, e.kind, e.source, e.calendar_id, e.location, e.raw, c.name AS calendar_name
       FROM events e LEFT JOIN calendars c ON c.id = e.calendar_id AND c.user_id = e.user_id
       WHERE e.user_id = ? AND e."start" < ? AND e."end" > ? ORDER BY e."start", e.id`,
    )
    .all(userId, toISO, fromISO) as EventRow[];
  const sessions = db
    .prepare(`SELECT id, title, "start", "end", status FROM planned_sessions WHERE user_id = ? AND "start" < ? AND "end" > ? AND status != 'skipped'`)
    .all(userId, toISO, fromISO) as Row[];
  const merged = new Map<string, CalItem>();
  const evItems: CalItem[] = [];
  for (const r of events) {
    const cal = r.calendar_id ? { id: r.calendar_id, name: r.calendar_name ?? r.calendar_id } : null;
    const key = r.source.startsWith("google") ? JSON.stringify([r.title, r.start, r.end, !!r.all_day]) : null;
    const seen = key ? merged.get(key) : undefined;
    if (seen) {
      if (cal && !seen.calendars!.some((c) => c.id === cal.id)) seen.calendars!.push(cal);
      continue;
    }
    const it: CalItem = {
      id: r.id, kind: "event", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: !!r.all_day,
      eventKind: r.kind ?? "event", source: r.source, calendarId: r.calendar_id, calendars: cal ? [cal] : [],
      url: eventLink(r.raw), location: r.location,
    };
    if (key) merged.set(key, it);
    evItems.push(it);
  }
  const out: CalItem[] = [
    ...evItems,
    ...sessions.map((r): CalItem => ({
      id: r.id, kind: "session", title: r.title ?? "(untitled)", start: r.start, end: r.end, allDay: false, status: r.status,
    })),
  ];
  return out.sort((a, b) => a.start.localeCompare(b.start));
}
