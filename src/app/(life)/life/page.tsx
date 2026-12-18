import Link from "next/link";

import { TodayView, type TodayState } from "@/components/life/today-view";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { calendarTimezone } from "@/lib/life/calendar";
import { getToday, type Today } from "@/lib/life/today";

const requestTime = () => new Date();
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function LifePage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const db = getDb();
  const tz = calendarTimezone(db, user.id, typeof sp.tz === "string" ? sp.tz : undefined);

  let data: Today | undefined;
  let state: TodayState;
  try {
    data = getToday(db, user.id, requestTime(), tz);
    state = data.agenda.length || data.tasks.length ? "success" : "empty";
  } catch (e) {
    console.error("life today: loading failed", e);
    state = "error";
  }

  return (
    <>
      <header className="flex flex-wrap items-center gap-4 border-b border-lf-border px-4 py-4 md:px-6">
        <Link href="/" className="text-sm underline">Home</Link>
        <h1 className="text-lg font-semibold">Calendar &amp; productivity</h1>
        <nav aria-label="Life" className="flex gap-4">
          <Link href="/life/calendar" className="text-sm underline">Calendar</Link>
          <Link href="/life/tasks" className="text-sm underline">Tasks</Link>
        </nav>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1">
        <TodayView state={state} tz={tz} data={data} />
      </main>
    </>
  );
}
