import type { CalItem } from "@/components/calendar/layout";

export type SlottedItem = CalItem & { colorSlot?: number };

const etDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD of an ISO instant in America/New_York. */
const etDay = (iso: string): string => etDate.format(new Date(iso));

/** Noon UTC for a YYYY-MM-DD key, safe from timezone drift. */
const noon = (d: string) => new Date(`${d}T12:00:00Z`);

export const dayNumber = (d: string) => Number(d.slice(8, 10));

export const weekdayShort = (d: string) =>
  noon(d).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });

export const monthName = (d: string) =>
  noon(d).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

export const longDay = (d: string) =>
  noon(d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

/** Accessible name for a day cell: long date plus the titles of its items. */
export const dayLabel = (d: string, items: CalItem[]) =>
  [`Open ${longDay(d)}`, ...items.map((i) => i.title)].join(", ");

export const calHref =(view: string, date: string) => `/calendar?view=${view}&date=${date}`;

export const isSession = (i: CalItem) => i.kind === "session";

export const isDone = (i: CalItem) => i.status === "done";

export const hoursOf = (i: CalItem) => Math.max(0, (Date.parse(i.end) - Date.parse(i.start)) / 3_600_000);

/** Items grouped by ET day key (all-day items by their UTC start day). */
export function groupByDay(items: CalItem[]): Map<string, CalItem[]> {
  const map = new Map<string, CalItem[]>();
  for (const it of items) {
    const key = it.allDay ? it.start.slice(0, 10) : etDay(it.start);
    const list = map.get(key);
    if (list) list.push(it);
    else map.set(key, [it]);
  }
  return map;
}

/** Stable palette index for a string key. */
export function sourceColorIndex(key: string, size = 8): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return h % size;
}

/** Key an item is coloured by: its calendar, else its source. */
export const colorKeyOf = (i: CalItem): string => i.calendarId ?? i.source ?? i.kind;
