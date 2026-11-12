export type NoWork = { days: number[]; start: string; end: string };
export type Boundaries = {
  tz: string;
  sleepStart: string;
  sleepEnd: string;
  noWork: NoWork[];
  bufferMin: number;
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_TZ = "America/New_York";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const hhmm = (v: unknown, d: string) => (typeof v === "string" && HHMM.test(v) ? v : d);

function validTz(v: unknown): string {
  if (typeof v !== "string" || !v) return DEFAULT_TZ;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: v });
    return v;
  } catch {
    return DEFAULT_TZ;
  }
}

/** Reads user_settings.prefs (object) and returns validated boundaries with defaults. */
export function parseBoundaries(prefs: unknown): Boundaries {
  const root = isObj(prefs) ? prefs : {};
  const planner = isObj(root.planner) ? root.planner : {};
  const b = isObj(planner.boundaries) ? planner.boundaries : {};
  const noWork: NoWork[] = [];
  if (Array.isArray(b.noWork)) {
    for (const w of b.noWork) {
      if (!isObj(w) || !Array.isArray(w.days)) continue;
      const days = w.days.filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6);
      if (typeof w.start === "string" && HHMM.test(w.start) && typeof w.end === "string" && HHMM.test(w.end)) {
        noWork.push({ days, start: w.start, end: w.end });
      }
    }
  }
  const buf = b.bufferMin;
  return {
    tz: validTz(root.timezone),
    sleepStart: hhmm(b.sleepStart, "23:00"),
    sleepEnd: hhmm(b.sleepEnd, "07:00"),
    noWork,
    bufferMin: typeof buf === "number" && Number.isFinite(buf) && buf >= 0 ? buf : 10,
  };
}
