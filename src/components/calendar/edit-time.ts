/** America/New_York wall-clock arithmetic for editing planner blocks (DST-correct, 15-minute grid). */
const ZONE = "America/New_York";
export const MIN_MS = 60_000;
export const DAY_MS = 86_400_000;
export const SNAP_MIN = 15;

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** The ET wall clock of an instant, expressed as a UTC-epoch ms. */
export function wallOf(ms: number): number {
  const p: Record<string, number> = {};
  for (const x of fmt.formatToParts(new Date(ms))) if (x.type !== "literal") p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second);
}

/** The instant whose ET wall clock is `wall`. */
export function fromWall(wall: number): number {
  let g = wall + 5 * 3_600_000;
  for (let i = 0; i < 3; i++) g -= wallOf(g) - wall;
  return g;
}

export const snapWall = (wall: number, stepMin = SNAP_MIN): number => Math.round(wall / (stepMin * MIN_MS)) * stepMin * MIN_MS;

/** Wall ms of midnight ET on a YYYY-MM-DD key. */
export const dayWall = (date: string): number => Date.parse(`${date}T00:00:00.000Z`);

export type TimeRange = { start: string; end: string };

/** Move a block by a pixel/day delta; the new start snaps to 15 min and the duration is kept. */
export function moveRange(r: TimeRange, deltaMin: number, dayShift = 0): TimeRange {
  const s = Date.parse(r.start);
  const dur = Date.parse(r.end) - s;
  const ns = fromWall(snapWall(wallOf(s) + deltaMin * MIN_MS) + dayShift * DAY_MS);
  return { start: new Date(ns).toISOString(), end: new Date(ns + dur).toISOString() };
}

/** Move the end by a delta; it snaps to 15 min and never goes below start + 15 min. */
export function resizeRange(r: TimeRange, deltaMin: number): TimeRange {
  const s = Date.parse(r.start);
  const ne = Math.max(fromWall(snapWall(wallOf(Date.parse(r.end)) + deltaMin * MIN_MS)), s + SNAP_MIN * MIN_MS);
  return { start: r.start, end: new Date(ne).toISOString() };
}

/** Range for a click-drag between two minute offsets (from midnight) in one ET day. */
export function rangeFromMinutes(date: string, a: number, b: number): TimeRange | null {
  const lo = Math.max(0, Math.min(a, b));
  const hi = Math.min(24 * 60, Math.max(a, b));
  const s = Math.round(lo / SNAP_MIN) * SNAP_MIN;
  const e = Math.round(hi / SNAP_MIN) * SNAP_MIN;
  if (e - s < SNAP_MIN) return null;
  const base = dayWall(date);
  return { start: new Date(fromWall(base + s * MIN_MS)).toISOString(), end: new Date(fromWall(base + e * MIN_MS)).toISOString() };
}

/** "YYYY-MM-DDTHH:MM" (a datetime-local value, read as ET) to an ISO instant; null when invalid. */
export function localToIso(v: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Number.isNaN(wall) ? null : new Date(fromWall(wall)).toISOString();
}

/** An instant as a datetime-local value in ET. */
export function isoToLocal(ms: number): string {
  return new Date(wallOf(ms)).toISOString().slice(0, 16);
}
