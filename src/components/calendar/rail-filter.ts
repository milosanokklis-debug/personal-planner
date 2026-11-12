import { calHref, sourceColorIndex, type SlottedItem } from "@/components/calendar/format";
import type { CalItem } from "@/components/calendar/layout";
import { CAL_PALETTE } from "@/components/calendar/tone";

export const SESSIONS_ID = "__sessions__";

const calendarIdsOf = (i: CalItem): string[] =>
  i.calendars && i.calendars.length > 0 ? i.calendars.map((c) => c.id) : i.calendarId ? [i.calendarId] : [];

/** Drop items whose calendars are all hidden; sessions follow SESSIONS_ID; calendar-less events stay. */
export function filterHidden<T extends CalItem>(items: T[], hidden: ReadonlySet<string>): T[] {
  if (hidden.size === 0) return items;
  return items.filter((i) => {
    if (i.kind === "session") return !hidden.has(SESSIONS_ID);
    const ids = calendarIdsOf(i);
    return ids.length === 0 || !ids.every((id) => hidden.has(id));
  });
}

type MiniDay ={ date: string; inMonth: boolean; isToday: boolean; isSelected: boolean; href: string };

const DAY_MS = 86_400_000;

/** 6x7 Monday-first grid for the month containing monthDate. */
export function miniMonthGrid(monthDate: string, selected: string, today: string, layer?: string): MiniDay[][] {
  const first = Date.parse(`${monthDate.slice(0, 7)}-01T00:00:00Z`);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const month = monthDate.slice(0, 7);
  const rows: MiniDay[][] = [];
  for (let r = 0; r < 6; r++) {
    const row: MiniDay[] = [];
    for (let c = 0; c < 7; c++) {
      const date = new Date(first + (r * 7 + c - offset) * DAY_MS).toISOString().slice(0, 10);
      row.push({
        date,
        inMonth: date.startsWith(month),
        isToday: date === today,
        isSelected: date === selected,
        href: calHref("day", date, layer),
      });
    }
    rows.push(row);
  }
  return rows;
}

export type RailCalendar = { id: string; name: string; fill: string };

/** Unique calendars across items (sessions excluded), sorted by name, with their palette fill. */
export function railCalendars(items: SlottedItem[]): RailCalendar[] {
  const seen = new Map<string, RailCalendar>();
  for (const i of items) {
    if (i.kind === "session") continue;
    for (const c of i.calendars ?? []) {
      if (seen.has(c.id)) continue;
      const idx =
        c.id === i.calendarId && i.colorSlot !== undefined ? i.colorSlot : sourceColorIndex(c.id, CAL_PALETTE.length);
      seen.set(c.id, { id: c.id, name: c.name, fill: CAL_PALETTE[idx % CAL_PALETTE.length].fill });
    }
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
