import type { Db } from "@/lib/db";
import { parseBoundaries } from "@/lib/planner/boundaries";

type Routine = { start: string; end: string; minMin: number; perWeek?: number };
type Profile = {
  sleep: { start: string; end: string; minHours: number };
  routines: Record<"breakfast" | "lunch" | "dinner" | "shower" | "workout", Routine>;
  freeFloorMin: number;
  bestHours: { start: string; end: string };
  projectWeeklyMinMin?: number;
  [k: string]: unknown;
};

const b = parseBoundaries({});
export const DEFAULT_PROFILE: Profile = {
  sleep: { start: b.sleepStart, end: b.sleepEnd, minHours: 7 },
  routines: {
    breakfast: { start: "07:00", end: "09:30", minMin: 15 },
    lunch: { start: "11:30", end: "14:00", minMin: 30 },
    dinner: { start: "17:30", end: "20:30", minMin: 30 },
    shower: { start: "06:30", end: "09:30", minMin: 15 },
    workout: { start: "06:00", end: "21:00", minMin: 45, perWeek: 3 },
  },
  freeFloorMin: 60,
  bestHours: { start: "09:00", end: "12:00" },
  projectWeeklyMinMin: 120,
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const bad = (m: string): never => { throw new Error(`invalid profile: ${m}`); };

function merge(base: Obj, patch: Obj): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    out[k] = isObj(v) && isObj(cur) ? merge(cur, v) : v;
  }
  return out;
}
const nonNeg = (v: unknown): boolean => typeof v === "number" && Number.isFinite(v) && v >= 0;
const mins = (t: string): number => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
function checkTimes(path: string, v: unknown): void {
  if (!isObj(v)) return bad(path);
  for (const k of ["start", "end"]) {
    const s = v[k];
    if (k in v && (typeof s !== "string" || !HHMM.test(s))) bad(`${path}.${k}`);
  }
  if (typeof v.start === "string" && typeof v.end === "string" && mins(v.start) >= mins(v.end) && path !== "sleep") bad(`${path} window`);
  for (const k of ["minMin", "minHours"]) if (k in v && !nonNeg(v[k])) bad(`${path}.${k}`);
  if (typeof v.minHours === "number" && v.minHours > 24) bad(`${path}.minHours`);
}
function validate(p: Obj): void {
  for (const k of ["freeFloorMin", "projectWeeklyMinMin"]) if (k in p && !nonNeg(p[k])) bad(k);
  if (typeof p.freeFloorMin === "number" && p.freeFloorMin > 1440) bad("freeFloorMin");
  if ("sleep" in p) checkTimes("sleep", p.sleep);
  if ("bestHours" in p) checkTimes("bestHours", p.bestHours);
  if ("routines" in p) {
    if (!isObj(p.routines)) bad("routines");
    else for (const [n, r] of Object.entries(p.routines)) checkTimes(`routines.${n}`, r);
  }
}
function stored(db: Db, userId: string): Obj {
  const row = db.prepare("SELECT data FROM user_profile WHERE user_id=?").get(userId) as { data: string } | undefined;
  if (!row) return {};
  try {
    const j: unknown = JSON.parse(row.data);
    return isObj(j) ? j : {};
  } catch {
    return {};
  }
}

/** Only what the user stored (no defaults merged in). */
export function getStoredProfile(db: Db, userId: string): Obj {
  return stored(db, userId);
}

export function getProfile(db: Db, userId: string): Profile {
  return merge(structuredClone(DEFAULT_PROFILE) as Obj, stored(db, userId)) as Profile;
}
export function setProfile(db: Db, userId: string, patch: Record<string, unknown>): Profile {
  if (!isObj(patch)) bad("not an object");
  validate(patch);
  const next = merge(stored(db, userId), patch);
  db.prepare(
    `INSERT INTO user_profile(user_id,data) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(userId, JSON.stringify(next));
  return getProfile(db, userId);
}
