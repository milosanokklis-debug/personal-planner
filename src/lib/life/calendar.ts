import type { Db } from "@/lib/db";

export type CalendarView = "day" | "week" | "month";
export const CALENDAR_VIEWS: CalendarView[] = ["day", "week", "month"];

/** One event or planned session; `days` are the local days (YYYY-MM-DD) it covers inside the requested range. */
export type CalendarItem = {
  id: string;
  kind: "event" | "session";
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  days: string[];
};

export type MonthCell = { date: string; inMonth: boolean; items: CalendarItem[] };

const DAY_MS = 86_400_000;

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

const weekday = (day: string) => new Date(`${day}T00:00:00.000Z`).getUTCDay();

export function isValidTimezone(tz: string | undefined): tz is string {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The local calendar day of an instant in an IANA timezone. */
export function localDay(instant: string | number, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(instant));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The user's timezone from user_settings, else the given one (e.g. the browser's), else UTC. */
export function calendarTimezone(db: Db, userId: string, fallback: string | undefined): string {
  const row = db.prepare("SELECT timezone FROM user_settings WHERE user_id = ?").get(userId) as { timezone: string } | undefined;
  if (isValidTimezone(row?.timezone)) return row.timezone;
  return isValidTimezone(fallback) ? fallback : "UTC";
}

/** Days shown by a view around `date`: from inclusive, to exclusive. Weeks start on Sunday; month covers whole weeks. */
export function viewRange(view: CalendarView, date: string): { from: string; to: string } {
  if (view === "day") return { from: date, to: addDays(date, 1) };
  if (view === "week") {
    const from = addDays(date, -weekday(date));
    return { from, to: addDays(from, 7) };
  }
  const first = `${date.slice(0, 7)}-01`;
  const last = addDays(shiftDate("month", first, 1), -1);
  return { from: addDays(first, -weekday(first)), to: addDays(last, 7 - weekday(last)) };
}

/** Moves `date` one view step forward (1) or back (-1); month steps land on the 1st. */
export function shiftDate(view: CalendarView, date: string, dir: 1 | -1): string {
  if (view === "day") return addDays(date, dir);
  if (view === "week") return addDays(date, 7 * dir);
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00.000Z`);
  d.setUTCMonth(d.getUTCMonth() + dir);
  return d.toISOString().slice(0, 10);
}

function coveredDays(start: string, end: string, allDay: boolean, tz: string, from: string, to: string): string[] {
  const s = Date.parse(start);
  const lastMs = Math.max(s, Date.parse(end) - 1);
  const first = allDay ? start.slice(0, 10) : localDay(s, tz);
  const last = allDay ? new Date(lastMs).toISOString().slice(0, 10) : localDay(lastMs, tz);
  const days: string[] = [];
  for (let d = first < from ? from : first; d <= last && d < to; d = addDays(d, 1)) days.push(d);
  return days;
}

type Row = { id: string; kind: "event" | "session"; title: string; start: string; end: string; all_day: number };

/**
 * The user's events and planned sessions on local days [from, to) in `tz`, sorted by start.
 * One indexed range query per table (idx_events_user_start, idx_planned_sessions_user_start); the bounds are
 * widened by a day so every UTC offset is covered, then rows are filtered by their local days.
 */
export function getCalendarRange(db: Db, userId: string, from: string, to: string, tz: string): CalendarItem[] {
  const lo = `${addDays(from, -1)}T00:00:00.000Z`;
  const hi = `${addDays(to, 1)}T00:00:00.000Z`;
  const rows = [
    ...(db.prepare(
      `SELECT id, 'event' AS kind, COALESCE(title, '') AS title, "start", "end", all_day FROM events
       WHERE user_id = ? AND "start" < ? AND "end" > ?`,
    ).all(userId, hi, lo) as Row[]),
    ...(db.prepare(
      `SELECT id, 'session' AS kind, title, "start", "end", 0 AS all_day FROM planned_sessions
       WHERE user_id = ? AND "start" < ? AND "end" > ?`,
    ).all(userId, hi, lo) as Row[]),
  ];
  return rows
    .map((r) => ({
      id: r.id, kind: r.kind, title: r.title, start: r.start, end: r.end, allDay: r.all_day === 1,
      days: coveredDays(r.start, r.end, r.all_day === 1, tz, from, to),
    }))
    .filter((i) => i.days.length > 0)
    .sort((a, b) => a.start.localeCompare(b.start) || a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
}

/** The month around `date` as whole Sunday-start weeks (4 to 6), each day with the items on it. */
export function buildMonthGrid(date: string, items: CalendarItem[]): MonthCell[][] {
  const { from, to } = viewRange("month", date);
  const month = date.slice(0, 7);
  const weeks: MonthCell[][] = [];
  for (let d = from; d < to; d = addDays(d, 1)) {
    if (weekday(d) === 0) weeks.push([]);
    weeks[weeks.length - 1].push({ date: d, inMonth: d.startsWith(month), items: items.filter((i) => i.days.includes(d)) });
  }
  return weeks;
}
