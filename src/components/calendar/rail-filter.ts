import type { SlottedItem } from "@/components/calendar/format";
import type { CalItem } from "@/components/calendar/layout";

export const SESSIONS_ID = "__sessions__";

// STUB: real logic arrives in the green phase.
export function filterHidden<T extends CalItem>(items: T[], hidden: ReadonlySet<string>): T[] {
  void hidden;
  return items;
}

export type MiniDay = { date: string; inMonth: boolean; isToday: boolean; isSelected: boolean; href: string };
export function miniMonthGrid(monthDate: string, selected: string, today: string): MiniDay[][] {
  void monthDate; void selected; void today;
  return [];
}

export type RailCalendar = { id: string; name: string; fill: string };
export function railCalendars(items: SlottedItem[]): RailCalendar[] {
  void items;
  return [];
}
