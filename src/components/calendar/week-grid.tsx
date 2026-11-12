import * as React from "react";

import { TimeGrid } from "@/components/calendar/time-grid";
import { weekLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";

/** Week (7 columns) time grid. */
export function WeekGrid({
  items,
  date,
  today,
  layer,
}: {
  items: CalItem[];
  date: string;
  today: string;
  layer?: string;
}) {
  // Memoised so TimeGrid sees a stable `dates` array across re-renders.
  const dates = React.useMemo(() => weekLayout([], date).days.map((d) => d.date), [date]);
  return <TimeGrid items={items} dates={dates} today={today} layer={layer} />;
}
