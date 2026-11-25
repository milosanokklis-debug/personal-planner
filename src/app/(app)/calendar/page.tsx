import { SetupWizard } from "@/components/wizard/setup-wizard";
import { CalendarView } from "@/components/calendar/calendar-view";
import type { CalLayer } from "@/components/calendar/layer-toggle";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseDate, parseView, todayET, viewRange } from "@/components/calendar/layout";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { materializeWizardSeries } from "@/lib/wizard/weekly";
import { listNotes } from "@/lib/planner/notes";
import { ensureFirstPlan } from "./first-plan";
import { getSessionsWithTodos } from "@/lib/todos";
import { filterItemsByLane, parseLane } from "@/lib/ops/lane";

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
  const layer: CalLayer = one(sp.layer) === "all" ? "all" : "plan";
  const { from, to } = viewRange(view, date);
  materializeWizardSeries(getDb(), user.id, new Date(), { fromMs: Date.parse(from), toMs: Date.parse(to) }); // weekly essentials/obligations also show in later weeks
  const lane = parseLane(one(sp.lane));
  const items = filterItemsByLane(loadCalendarItems(getDb(), user.id, from, to, layer), lane);
  void ensureFirstPlan(getDb(), user.id);
  const notes = listNotes(getDb(), user.id).map((n) => ({ ref: n.ref, kind: n.kind, note: n.note }));
  const sessions = view === "day" ? getSessionsWithTodos(getDb(), user.id, date) : [];

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 overflow-hidden p-2 md:flex-row md:gap-3 md:p-3">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <CalendarView view={view} date={date} today={today} items={items} sessions={sessions} explicitView={explicitView} layer={layer} lane={lane} notes={notes} />
      </div>
      <SetupWizard />
    </div>
  );
}
