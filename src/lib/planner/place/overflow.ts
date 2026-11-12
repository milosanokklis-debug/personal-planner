import { addDays, localDate, parseInstant, zonedToUtc } from "../slots";
import type { Interval } from "../slots";
import type { Cut, PlaceInput, PlaceProject, PlacedBlock, Routine } from "./types";

export const MIN = 60_000;
export const DAY = 86_400_000;
export const TRAVEL_MIN = 15;
export const FREE_MIN = 10;
export const DEFAULT_FLOOR_MIN = 60;
export const DEFAULT_WEEKLY_MIN = 120;
export const CHUNK_MAX = 90;
export const DEFAULT_TZ = "America/New_York";

export const tzOf = (input: PlaceInput): string => input.tz ?? DEFAULT_TZ;

/** Parse a window/now/deadline value in the input's zone (date-only values are local days). */
export const instant = (input: PlaceInput, v: string, endOfDay = false): number => parseInstant(v, tzOf(input), endOfDay);

/** A short window still owes a full week. */
export const weekFraction = (dayCount: number): number => (dayCount < 7 ? 1 : dayCount / 7);

/** Projects due within 14 days are scheduled like tasks. */
export function isTaskProject(p: PlaceProject, nowMs: number, tz: string): boolean {
  return Boolean(p.deadline) && (parseInstant(p.deadline as string, tz, true) - nowMs) / DAY <= 14;
}

/** Weekly-minimum multiplier for a project that is not task-like: x2 within 21 days, x1.5 within 30. */
export function projectFactor(p: PlaceProject, nowMs: number, tz: string): number {
  if (!p.deadline) return 1;
  const left = (parseInstant(p.deadline, tz, true) - nowMs) / DAY;
  if (left <= 21) return 2;
  if (left <= 30) return 1.5;
  return 1;
}

/** A routine's window for the night/day starting on `date`; wraps past midnight when it ends earlier than it starts. */
export function routineWindow(r: Routine, date: string, tz: string): [number, number] {
  const wraps = r.windowStart > r.windowEnd;
  return [zonedToUtc(date, r.windowStart, tz), zonedToUtc(wraps ? addDays(date, 1) : date, r.windowEnd, tz)];
}

/** Days whose free time, measured over [max(dayStart, from), min(dayEnd, to)), is under the floor. */
export function lowFreeDays(blocks: PlacedBlock[], days: string[], tz: string, floor: number, from: number, to: number) {
  const out: { date: string; free: number }[] = [];
  for (const date of days) {
    const [ds, de] = dayBounds(date, tz);
    const free = freeMinutesOn(blocks, date, tz, Math.max(ds, from), Math.min(de, to));
    if (free < floor) out.push({ date, free });
  }
  return out;
}

/**
 * Overflow levels, each placing tasks then projects (base minimums first, then deadline extra), tried in order
 * until every task fits and every project base is met:
 * 0 = full free time after chunks and routines at target, 1 = free tails cut to 10 min (never below the daily floor),
 * 2 = routines cut down to their minimum. Project extra that does not fit is cut; a base that still does not fit warns.
 */
export type Level = 0 | 1 | 2;
export const LEVELS: Level[] = [0, 1, 2];

/** Free block after a task chunk: 15 min per hour, rounded up to 5, at least 10. */
export function freeAfterMin(chunkMin: number): number {
  return Math.max(FREE_MIN, Math.ceil(chunkMin / 4 / 5) * 5);
}

/** Split minutes into near-equal chunks of 45-90 min in 5 min steps (a total under 45 stays one chunk). */
export function splitChunks(total: number): number[] {
  if (!Number.isFinite(total) || total <= 0) return [];
  const n = Math.ceil(total / CHUNK_MAX);
  const base = Math.floor(total / n / 5) * 5;
  const sizes = Array<number>(n).fill(base);
  let rest = total - base * n;
  for (let i = 0; rest > 0; i = (i + 1) % n) {
    const add = Math.min(5, rest);
    sizes[i] += add;
    rest -= add;
  }
  return sizes;
}

/** Local "YYYY-MM-DD" dates touched by the window [start, end). */
export function localDays(start: number, end: number, tz: string): string[] {
  const days: string[] = [];
  if (!(end > start)) return days;
  const last = localDate(end - 1, tz);
  for (let d = localDate(start, tz); d <= last; d = addDays(d, 1)) days.push(d);
  return days;
}

export function dayBounds(date: string, tz: string): Interval {
  return [zonedToUtc(date, "00:00", tz), zonedToUtc(addDays(date, 1), "00:00", tz)];
}

export function freeMinutesOn(blocks: PlacedBlock[], date: string, tz: string, from?: number, to?: number): number {
  const [bs, be] = dayBounds(date, tz);
  const ds = from ?? bs;
  const de = to ?? be;
  let total = 0;
  for (const b of blocks) {
    if (b.category !== "free") continue;
    const s = Math.max(Date.parse(b.start), ds);
    const e = Math.min(Date.parse(b.end), de);
    if (e > s) total += (e - s) / MIN;
  }
  return total;
}

const STAGE_ORDER = { free: 0, project: 1, routine: 2 } as const;

/** Cuts in spec order: free above the floor, project above its minimum, routines to minimum. */
export function sortCuts(cuts: Cut[]): Cut[] {
  return cuts.filter((c) => c.minutes > 0).sort((a, b) => STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]);
}

/** Soft commitments are never cut silently: once anything beyond free time had to give, ask about them. */
export function needsSoftQuestion(cuts: Cut[], atRiskCount: number): boolean {
  return atRiskCount > 0 || cuts.some((c) => c.stage !== "free");
}
