// Non-functional stub: exists so tests/core/calendar.test.ts fails on assertions, not imports.

import type { CalItem, CalView } from "@/components/calendar/layout";

export type CalendarViewProps = {
  view: CalView;
  date: string;
  today: string;
  items: CalItem[];
};

export function CalendarView(_props: CalendarViewProps) {
  return <div />;
}
