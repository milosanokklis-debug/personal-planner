/*
 * Goal input shape (what the planner reads). Times are ET wall-clock.
 *
 * kind          personal | necessity | job | work | homework | gym | other
 *               Tabs: Goals = personal, homework, gym, other; Necessities = necessity;
 *               Jobs = job; Work = work.
 * title         1-120 chars (required on create)
 * notes         <= 1000 chars or null
 * duration_min  integer 5-720 or null
 * priority      integer 0-3 (3 highest), default 0
 * active        0/1 (booleans accepted), default 1
 * deadline      YYYY-MM-DD or null
 * frequency     "daily" | "weekly" | "once" | "<n>x/week" (n 1-14), or null (unspecified)
 * preferred_times  JSON text {"days":[0-6 Mon..Sun], "windows":[{"from":"HH:MM","to":"HH:MM"}]}
 *               (both keys optional); the API takes/returns the decoded object
 * constraints   JSON text, array of
 *               {"type":"not_before"|"not_after","time":"HH:MM","days"?:[0-6]} or
 *               {"type":"shift","days":[0-6],"from":"HH:MM","to":"HH:MM"}
 */

const KINDS =["personal", "necessity", "job", "work", "homework", "gym", "other"] as const;
export type GoalKind = (typeof KINDS)[number];

export const TAB_KINDS: Record<string, GoalKind[]> = {
  Goals: ["personal", "homework", "gym", "other"],
  Necessities: ["necessity"],
  Jobs: ["job"],
  Work: ["work"],
};

type Window = { from: string; to: string };
export type PreferredTimes = { days?: number[]; windows?: Window[] };
export type Constraint =
  | { type: "not_before" | "not_after"; time: string; days?: number[] }
  | { type: "shift"; days: number[]; from: string; to: string };

export type GoalInput = {
  kind: GoalKind;
  title: string;
  notes: string | null;
  duration_min: number | null;
  frequency: string | null;
  preferred_times: PreferredTimes | null;
  constraints: Constraint[] | null;
  deadline: string | null;
  priority: number;
  active: 0 | 1;
};

export function parseFrequency(s: string): { perWeek: number } | { once: true } | null {
  if (s === "daily") return { perWeek: 7 };
  if (s === "weekly") return { perWeek: 1 };
  if (s === "once") return { once: true };
  const m = /^([1-9]\d?)x\/week$/.exec(s);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 14 ? { perWeek: n } : null;
}

const MAX_ITEMS = 50;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isTime = (v: unknown): v is string => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isDays = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
const isInt = (v: unknown, lo: number, hi: number): v is number =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;

function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function checkPreferred(v: unknown): string | null {
  if (!isObj(v)) return "preferred_times must be an object";
  if (v.days !== undefined && (!isDays(v.days) || v.days.length > MAX_ITEMS))
    return `preferred_times.days must be integers 0-6 (at most ${MAX_ITEMS})`;
  if (v.windows !== undefined) {
    if (!Array.isArray(v.windows) || v.windows.length > MAX_ITEMS)
      return `preferred_times.windows must be an array (at most ${MAX_ITEMS})`;
    for (const w of v.windows)
      if (!isObj(w) || !isTime(w.from) || !isTime(w.to)) return "preferred_times.windows need HH:MM from/to";
  }
  return null;
}

/** Rebuilds a validated preferred_times object from its known keys only. */
function cleanPreferred(v: Record<string, unknown>): PreferredTimes {
  const out: PreferredTimes = {};
  if (v.days !== undefined) out.days = [...(v.days as number[])];
  if (v.windows !== undefined)
    out.windows = (v.windows as Window[]).map((w) => ({ from: w.from, to: w.to }));
  return out;
}

/** Rebuilds a validated constraint from its known keys only. */
function cleanConstraint(c: Constraint): Constraint {
  if (c.type === "shift") return { type: "shift", days: [...c.days], from: c.from, to: c.to };
  return c.days === undefined
    ? { type: c.type, time: c.time }
    : { type: c.type, time: c.time, days: [...c.days] };
}

function checkConstraint(c: unknown): string | null {
  if (!isObj(c)) return "constraint must be an object";
  if (c.type === "not_before" || c.type === "not_after") {
    if (!isTime(c.time)) return "constraint time must be HH:MM";
    if (c.days !== undefined && (!isDays(c.days) || c.days.length > MAX_ITEMS))
      return `constraint days must be integers 0-6 (at most ${MAX_ITEMS})`;
    return null;
  }
  if (c.type === "shift") {
    if (!isDays(c.days) || c.days.length === 0 || c.days.length > MAX_ITEMS)
      return `shift days must be integers 0-6 (1-${MAX_ITEMS} items)`;
    if (!isTime(c.from) || !isTime(c.to)) return "shift from/to must be HH:MM";
    return null;
  }
  return "unknown constraint type";
}

/**
 * Validates a goal body. partial=true (PATCH) only checks supplied keys.
 * Unknown keys (e.g. user_id) are ignored. Returns the cleaned fields or an error message.
 */
export function validateGoalInput(
  body: Record<string, unknown>,
  partial = false,
): { ok: true; value: Partial<GoalInput> } | { ok: false; error: string } {
  const out: Partial<GoalInput> = {};
  const has = (k: string) => body[k] !== undefined;
  const fail = (error: string) => ({ ok: false as const, error });

  if (!partial || has("kind")) {
    if (!(KINDS as readonly unknown[]).includes(body.kind)) return fail(`kind must be one of ${KINDS.join(", ")}`);
    out.kind = body.kind as GoalKind;
  }
  if (!partial || has("title")) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (title.length < 1 || title.length > 120) return fail("title must be 1-120 characters");
    out.title = title;
  }
  if (has("notes")) {
    if (body.notes !== null && (typeof body.notes !== "string" || body.notes.length > 1000))
      return fail("notes must be at most 1000 characters");
    out.notes = body.notes as string | null;
  }
  if (has("duration_min")) {
    if (body.duration_min !== null && !isInt(body.duration_min, 5, 720))
      return fail("duration_min must be an integer 5-720");
    out.duration_min = body.duration_min as number | null;
  }
  if (has("frequency")) {
    if (body.frequency !== null && (typeof body.frequency !== "string" || !parseFrequency(body.frequency)))
      return fail("frequency must be daily, weekly, once or <n>x/week (n 1-14)");
    out.frequency = body.frequency as string | null;
  }
  if (has("preferred_times")) {
    if (body.preferred_times !== null) {
      const e = checkPreferred(body.preferred_times);
      if (e) return fail(e);
    }
    out.preferred_times =
      body.preferred_times === null ? null : cleanPreferred(body.preferred_times as Record<string, unknown>);
  }
  if (has("constraints")) {
    if (body.constraints !== null) {
      if (!Array.isArray(body.constraints) || body.constraints.length > MAX_ITEMS)
        return fail(`constraints must be an array (at most ${MAX_ITEMS})`);
      for (const c of body.constraints) {
        const e = checkConstraint(c);
        if (e) return fail(e);
      }
    }
    out.constraints =
      body.constraints === null ? null : (body.constraints as Constraint[]).map(cleanConstraint);
  }
  if (has("deadline")) {
    if (body.deadline !== null && !isDate(body.deadline)) return fail("deadline must be YYYY-MM-DD");
    out.deadline = body.deadline as string | null;
  }
  if (has("priority")) {
    if (!isInt(body.priority, 0, 3)) return fail("priority must be an integer 0-3");
    out.priority = body.priority;
  }
  if (has("active")) {
    if (body.active !== 0 && body.active !== 1 && typeof body.active !== "boolean")
      return fail("active must be 0 or 1");
    out.active = body.active === true || body.active === 1 ? 1 : 0;
  }
  if (partial && Object.keys(out).length === 0) return fail("no valid fields to update");
  return { ok: true, value: out };
}
