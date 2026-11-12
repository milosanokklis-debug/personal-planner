
export type Slot = { start: string; end: string };
export type Period = { kind: "term" | "break" | "holiday" | "finals"; start: string; end: string };

export type Interval = [number, number];
const DAY = 86400000;

function offsetMs(tz: string, utc: number): number {
  const sec = Math.floor(utc / 1000) * 1000;
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(new Date(sec));
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second")) - sec;
}

/** Wall-clock "YYYY-MM-DD" + "HH:MM" in tz to UTC ms (DST-correct). "24:00" is allowed. */
export function zonedToUtc(date: string, time: string, tz: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const naive = Date.UTC(y, m - 1, d, h, mi);
  const guess = naive - offsetMs(tz, naive);
  return naive - offsetMs(tz, guess);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** ISO instant or date-only "YYYY-MM-DD" (start of that day in tz, or end of it when endOfDay) to UTC ms; NaN if unparsable. */
export function parseInstant(v: string, tz: string, endOfDay = false): number {
  if (!DATE_ONLY.test(v)) return Date.parse(v);
  if (Number.isNaN(Date.parse(`${v}T00:00:00Z`))) return NaN;
  return zonedToUtc(endOfDay ? addDays(v, 1) : v, "00:00", tz);
}

export function localDate(utc: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(utc));
}

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

export function subtract(base: Interval[], cut: Interval[]): Interval[] {
  let out = base;
  for (const [cs, ce] of cut) {
    const next: Interval[] = [];
    for (const [s, e] of out) {
      if (ce <= s || cs >= e) next.push([s, e]);
      else {
        if (cs > s) next.push([s, cs]);
        if (ce < e) next.push([ce, e]);
      }
    }
    out = next;
  }
  return out;
}
