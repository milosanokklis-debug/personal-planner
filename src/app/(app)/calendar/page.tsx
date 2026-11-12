import { CalendarView } from "@/components/calendar/calendar-view";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseDate, parseView, todayET, viewRange } from "@/components/calendar/layout";
import { requireUser } from "@/lib/auth/session";
import { PageHeader } from "@/components/shell/page-header";
import { getDb } from "@/lib/db";
import { getSessionsWithTodos } from "@/lib/todos";

export const dynamic = "force-dynamic";

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const today = todayET();
  const rawView = one(sp.view);
  const view = parseView(rawView);
  const explicitView = rawView === "day" || rawView === "week" || rawView === "month" || rawView === "year";
  const date = parseDate(one(sp.date)) ?? today;
  const { from, to } = viewRange(view, date);
  const items = loadCalendarItems(getDb(), user.id, from, to);
  const sessions = view === "day" ? getSessionsWithTodos(getDb(), user.id, date) : [];

  return (
    <>
      <PageHeader title="Calendar" />
      <div className="p-4 md:p-8">
        <CalendarView view={view} date={date} today={today} items={items} sessions={sessions} explicitView={explicitView} />
      </div>
    </>
  );
}
