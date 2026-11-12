// Non-functional stub: exists so tests/core/calendar.test.ts fails on assertions, not imports.

export type CalItem = {
  id: string;
  kind: "event" | "session";
  title: string;
  start: string;
  end: string;
  allDay: boolean;
};

export type CalView = "day" | "week" | "month" | "year";

export type TimedPlacement = {
  item: CalItem;
  top: number;
  height: number;
  lane: number;
  lanes: number;
};

export type WeekDay = {
  date: string;
  allDay: CalItem[];
  timed: TimedPlacement[];
};

export type WeekLayout = { days: WeekDay[] };

export type MonthCell = { date: string; muted: boolean };

export type MonthRow = { band: boolean; days: MonthCell[] };

export function weekLayout(_items: CalItem[], _date: string): WeekLayout {
  return { days: [] };
}

export function monthGrid(_date: string): MonthRow[] {
  return [];
}

export function navigate(_view: CalView, date: string, _step: number): string {
  return date;
}
