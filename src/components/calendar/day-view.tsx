import { DaySessionsPanel } from "@/components/calendar/day-sessions-panel";
import type { CalItem } from "@/components/calendar/layout";
import { TimeGrid } from "@/components/calendar/time-grid";
import type { DaySession } from "@/lib/todos";

const ONE = (d: string) => [d];

/** Day timeline beside (lg) or above (smaller) the sessions panel. */
export function DayView({
  date,
  today,
  items,
  sessions,
}: {
  date: string;
  today: string;
  items: CalItem[];
  sessions: DaySession[];
}) {
  return (
    <div data-testid="day-view" className="flex flex-col gap-4 lg:flex-row">
      <div className="min-w-0 lg:flex-1">
        <TimeGrid items={items} dates={ONE(date)} today={today} />
      </div>
      <div className="min-w-0 lg:w-[22rem] lg:shrink-0">
        <DaySessionsPanel sessions={sessions} />
      </div>
    </div>
  );
}
