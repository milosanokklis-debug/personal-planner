import * as React from "react";

import { TimeGrid } from "@/components/calendar/time-grid";
import { weekLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";

/** Week (7 columns) or day (1 column) time grid. */
export function WeekGrid({
  items,
  date,
  today,
  single,
}: {
  items: CalItem[];
  date: string;
  today: string;
  single?: boolean;
}) {
  // Memoised so TimeGrid sees a stable `dates` array across re-renders.
  const dates = React.useMemo(
    () => (single ? [date] : weekLayout([], date).days.map((d) => d.date)),
    [single, date],
  );
  return <TimeGrid items={items} dates={dates} today={today} />;
}
