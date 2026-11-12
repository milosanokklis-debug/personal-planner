import { CalendarView } from "@/components/calendar/calendar-view";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseDate, parseView, todayET, viewRange } from "@/components/calendar/layout";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listQuestions } from "@/lib/triage/questions";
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
  const layer: "plan" | "all" = one(sp.layer) === "all" ? "all" : "plan";
  const { from, to } = viewRange(view, date);
  const items = loadCalendarItems(getDb(), user.id, from, to, layer);
  const questions = view === "day"
    ? listQuestions(getDb(), user.id, "open").map(({ id, kind, prompt, ref_type, ref_id }) => ({ id, kind, prompt, ref_type, ref_id }))
    : [];
  const sessions = view === "day" ? getSessionsWithTodos(getDb(), user.id, date) : [];

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden p-2 md:p-3">
      <CalendarView view={view} date={date} today={today} items={items} sessions={sessions} explicitView={explicitView} layer={layer} questions={questions} />
    </div>
  );
}
