import Link from "next/link";

import { CalendarView, type CalendarState } from "@/components/life/calendar-view";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import {
  addDays, CALENDAR_MODES, calendarTimezone, getCalendarRange, localDay, viewRange,
  type CalendarItem, type CalendarMode,
} from "@/lib/life/calendar";

const requestTime = () => Date.now();
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : undefined);
const isDay = (v: string | undefined): v is string =>
  !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00.000Z`)) && addDays(v, 0) === v;

export default async function CalendarPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const db = getDb();
  const tz = calendarTimezone(db, user.id, one(sp.tz));
  const today = localDay(requestTime(), tz);
  const viewParam = one(sp.view);
  const view: CalendarMode = CALENDAR_MODES.find((v) => v === viewParam) ?? "week";
  const dateParam = one(sp.date);
  const date = isDay(dateParam) ? dateParam : today;

  let items: CalendarItem[] = [];
  let state: CalendarState;
  try {
    const { from, to } = viewRange(view, date);
    items = getCalendarRange(db, user.id, from, to, tz);
    state = items.length ? "success" : "empty";
  } catch (e) {
    console.error(`life calendar: loading ${view} ${date} failed`, e);
    state = "error";
  }

  return (
    <>
      <header className="flex items-center gap-4 border-b border-lf-border px-4 py-4 md:px-6">
        <Link href="/life" className="text-sm underline">Life</Link>
        <h1 className="text-lg font-semibold">Calendar</h1>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1">
        <CalendarView key={`${view}:${date}`} state={state} view={view} date={date} today={today} tz={tz} items={items} />
      </main>
    </>
  );
}
