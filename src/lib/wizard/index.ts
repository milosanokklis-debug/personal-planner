import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { createGoal, updateGoal } from "@/lib/goals";
import { parseFrequency, type GoalKind } from "@/lib/goals/schema";
import { getProfile, getStoredProfile, setProfile } from "@/lib/memory/profile";
import { normalizeTitle } from "@/lib/triage/store";
import { loadSettings } from "@/lib/planner/context";
import { addDays, localDate, weekday, zonedToUtc } from "@/lib/planner/slots";
import { getSeries, materializeWizardSeries, setSeries, type Series } from "./weekly";

// Used by tests and the calendar page via this entry point.
export { materializeWizardSeries };

export const STEPS = ["essentials", "meals-sleep", "tasks", "obligations", "goals"] as const;
export type Step = (typeof STEPS)[number];
export class WizardInputError extends Error {}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const bad = (m: string): never => { throw new WizardInputError(m); };
const str = (v: unknown, path: string, max: number): string => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : bad(path));
const int = (v: unknown, path: string, lo: number, hi: number): number => (Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi ? (v as number) : bad(path));
const list = (v: unknown, path: string, max = 200): unknown[] => (Array.isArray(v) && v.length <= max ? v : bad(path));
const iso = (v: unknown, path: string): string => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : bad(path));

type Ev = { title: string; start: string; end: string } | { title: string; days: number[]; startMin: number; endMin: number };
const events = (v: unknown, path: string): Ev[] => list(v, path).map((e, i) => {
  const o = isObj(e) ? e : bad(`${path}[${i}]`);
  if (o.days !== undefined) {
    const days = list(o.days, `${path}[${i}].days`, 7).map((d) => int(d, `${path}[${i}].days`, 0, 6));
    const startMin = int(o.startMin, `${path}[${i}].startMin`, 0, 1439), endMin = int(o.endMin, `${path}[${i}].endMin`, 1, 1440);
    return days.length && endMin > startMin ? { title: str(o.title, `${path}[${i}].title`, 200), days: [...new Set(days)].sort(), startMin, endMin } : bad(`${path}[${i}] window`);
  }
  const start = iso(o.start, `${path}[${i}].start`), end = iso(o.end, `${path}[${i}].end`);
  return Date.parse(end) > Date.parse(start) ? { title: str(o.title, `${path}[${i}].title`, 200), start, end } : bad(`${path}[${i}] end before start`);
});

const MEALS = ["breakfast", "lunch", "dinner"];
const KINDS = ["series", "title", "event"] as const;
const GOAL_KINDS: GoalKind[] = ["personal", "necessity", "homework", "gym", "other"];

function ensureRow(db: Db, userId: string): void {
  db.prepare("INSERT OR IGNORE INTO wizard_progress(user_id) VALUES(?)").run(userId);
}
const replaceEvents = (db: Db, userId: string, kind: "event" | "obligation", evs: Ev[], now?: Date) => {
  // Series instances from past weeks stay (history); one-offs (raw NULL) and this week onward are replaced.
  // Without `now` everything is replaced.
  const tz = loadSettings(db, userId).tz, today = localDate((now ?? new Date()).getTime(), tz);
  const cutoff = now ? new Date(zonedToUtc(addDays(today, -((weekday(today) + 6) % 7)), "00:00", tz)).toISOString() : "";
  db.prepare(`DELETE FROM events WHERE user_id = ? AND source = 'wizard' AND kind = ? AND (raw IS NULL OR "start" >= ?)`).run(userId, kind, cutoff);
  const ins = db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",kind) VALUES(?,?,'wizard',?,?,?,?,?)`);
  const mine: Series[] = [];
  for (const e of evs) {
    const id = randomUUID();
    if ("days" in e) mine.push({ id, kind, title: e.title, days: e.days, startMin: e.startMin, endMin: e.endMin });
    else ins.run(id, userId, id, e.title, e.start, e.end, kind);
  }
  setSeries(db, userId, kind, mine);
};

/** Validates fully, then returns the writer: nothing is saved when the input is invalid. */
function plan(step: Step, payload: unknown): (db: Db, userId: string, now?: Date) => void {
  const p = isObj(payload) ? payload : bad("payload must be an object");
  if (step === "essentials") {
    const rules = list(p.rules, "rules").map((r, i) => {
      const o = isObj(r) ? r : bad(`rules[${i}]`);
      if (!KINDS.includes(o.kind as never) || typeof o.essential !== "boolean") bad(`rules[${i}]`);
      const value = str(o.value, `rules[${i}].value`, 200);
      const calendarId = o.calendarId == null ? null : str(o.calendarId, `rules[${i}].calendarId`, 200);
      return { kind: o.kind as string, value: o.kind === "title" ? normalizeTitle(value) : value, calendarId, essential: o.essential ? 1 : 0 };
    });
    const evs = events(p.events, "events");
    return (db, uid, now) => {
      db.prepare("DELETE FROM essential_rules WHERE user_id = ?").run(uid);
      const ins = db.prepare("INSERT INTO essential_rules(id,user_id,calendar_id,match_kind,match_value,essential) VALUES(?,?,?,?,?,?)");
      for (const r of rules) ins.run(randomUUID(), uid, r.calendarId, r.kind, r.value, r.essential);
      replaceEvents(db, uid, "event", evs, now);
    };
  }
  if (step === "meals-sleep") {
    const patch: Obj = {};
    if (p.sleep !== undefined) patch.sleep = isObj(p.sleep) ? p.sleep : bad("sleep");
    if (p.routines !== undefined) {
      const r = isObj(p.routines) ? p.routines : bad("routines");
      if (Object.keys(r).some((k) => !MEALS.includes(k))) bad("routines: only breakfast, lunch and dinner");
      patch.routines = r;
    }
    return (db, uid) => {
      try { setProfile(db, uid, patch); } catch (e) { throw e instanceof Error && e.message.startsWith("invalid profile") ? new WizardInputError(e.message) : e; }
    };
  }
  if (step === "tasks") {
    const blocks = list(p.blocks, "blocks").map((b, i) => {
      const o = isObj(b) ? b : bad(`blocks[${i}]`);
      const days = list(o.days, `blocks[${i}].days`, 7).map((d) => int(d, `blocks[${i}].days`, 0, 6));
      const startMin = int(o.startMin, `blocks[${i}].startMin`, 0, 1439), endMin = int(o.endMin, `blocks[${i}].endMin`, 1, 1440);
      if (!days.length || endMin <= startMin) bad(`blocks[${i}] window`);
      return {
        kind: str(o.kind, `blocks[${i}].kind`, 40), label: str(o.label, `blocks[${i}].label`, 120), days: [...new Set(days)], startMin, endMin,
        maxBlockMin: o.maxBlockMin === undefined ? 90 : int(o.maxBlockMin, `blocks[${i}].maxBlockMin`, 15, 180),
        sources: list(o.sources ?? [], `blocks[${i}].sources`, 20).map((s, j) => {
          const p = `blocks[${i}].sources[${j}]`, so = isObj(s) ? s : bad(p);
          const type = str(so.type, p, 20);
          if (!["gmail", "canvas", "ics", "calendar"].includes(type)) bad(p);
          return { type, ...(so.linked_account_id === undefined ? {} : { linked_account_id: str(so.linked_account_id, p, 80) }), ...(so.calendar_id === undefined ? {} : { calendar_id: str(so.calendar_id, p, 200) }) };
        }),
      };
    });
    return (db, uid) => {
      db.prepare("DELETE FROM task_blocks WHERE user_id = ?").run(uid);
      const ins = db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)");
      for (const b of blocks) ins.run(randomUUID(), uid, b.kind, b.label, JSON.stringify(b.days), b.startMin, b.endMin, b.maxBlockMin, JSON.stringify(b.sources));
    };
  }
  if (step === "obligations") {
    const evs = events(p.events, "events");
    return (db, uid, now) => replaceEvents(db, uid, "obligation", evs, now);
  }
  const goals = list(p.goals, "goals", 50).map((g, i) => {
    const o = isObj(g) ? g : bad(`goals[${i}]`);
    if (!GOAL_KINDS.includes(o.kind as GoalKind)) bad(`goals[${i}].kind`);
    const frequency = o.frequency == null ? null : str(o.frequency, `goals[${i}].frequency`, 20);
    if (frequency && !parseFrequency(frequency)) bad(`goals[${i}].frequency`);
    return { title: str(o.title, `goals[${i}].title`, 120), kind: o.kind as GoalKind, duration_min: o.durationMin == null ? null : int(o.durationMin, `goals[${i}].durationMin`, 5, 720), frequency };
  });
  const floor = p.freeFloorMin === undefined ? undefined : int(p.freeFloorMin, "freeFloorMin", 0, 1440);
  return (db, uid) => {
    const keep: string[] = [];
    for (const g of goals) {
      const have = db.prepare("SELECT id FROM goals WHERE user_id = ? AND kind = ? AND title = ?").get(uid, g.kind, g.title) as { id: string } | undefined;
      if (have) { updateGoal(db, uid, have.id, { duration_min: g.duration_min, frequency: g.frequency, active: 1 }); keep.push(have.id); }
      else keep.push(createGoal(db, uid, g).id);
    }
    // The step lists every active goal (prefill), so one no longer listed was removed by the user.
    for (const { id } of db.prepare("SELECT id FROM goals WHERE user_id = ? AND active = 1").all(uid) as { id: string }[]) if (!keep.includes(id)) updateGoal(db, uid, id, { active: 0 });
    if (floor !== undefined) setProfile(db, uid, { freeFloorMin: floor });
  };
}

/** Saves one step (replacing that step's earlier data) and records it as done; throws WizardInputError and saves nothing on bad input. */
export function saveStep(db: Db, userId: string, step: Step, payload: unknown, now?: Date): void {
  const n = STEPS.indexOf(step) + 1;
  if (!n) bad("unknown step");
  const write = plan(step, payload);
  db.transaction(() => {
    write(db, userId, now);
    if (now && (step === "essentials" || step === "obligations")) materializeWizardSeries(db, userId, now);
    ensureRow(db, userId);
    const r = db.prepare("SELECT current_step, steps_done FROM wizard_progress WHERE user_id = ?").get(userId) as { current_step: number; steps_done: string };
    const done = [...new Set([...(JSON.parse(r.steps_done) as number[]), n])].sort();
    db.prepare("UPDATE wizard_progress SET current_step = ?, steps_done = ?, updated_at = ? WHERE user_id = ?")
      .run(Math.max(r.current_step, Math.min(5, n + 1)), JSON.stringify(done), new Date().toISOString(), userId);
  })();
}

const setStatus = (db: Db, userId: string, status: "completed" | "in_progress") => {
  ensureRow(db, userId);
  db.prepare("UPDATE wizard_progress SET status = ?, current_step = CASE WHEN ? = 'completed' THEN current_step ELSE 1 END, updated_at = ? WHERE user_id = ?")
    .run(status, status, new Date().toISOString(), userId);
};
export const completeWizard = (db: Db, userId: string): void => setStatus(db, userId, "completed");
/** Back to step 1 for editing; saved data and stepsDone stay, so planning scope is kept. */
export const restartWizard = (db: Db, userId: string): void => setStatus(db, userId, "in_progress");

const parse = <T>(s: string, d: T): T => { try { return JSON.parse(s) as T; } catch { return d; } };
export const listGoals = (db: Db, userId: string) =>
  (db.prepare("SELECT id, title, kind, duration_min, frequency FROM goals WHERE user_id = ? AND active = 1 ORDER BY created_at, id").all(userId) as { id: string; title: string; kind: string; duration_min: number | null; frequency: string | null }[])
    .map((g) => ({ id: g.id, title: g.title, kind: g.kind, durationMin: g.duration_min, frequency: g.frequency }));

export function getWizardState(db: Db, userId: string) {
  const r = db.prepare("SELECT current_step, status, steps_done FROM wizard_progress WHERE user_id = ?").get(userId) as { current_step: number; status: "in_progress" | "completed"; steps_done: string } | undefined;
  const st = getStoredProfile(db, userId);
  const evs = (kind: string) => [
    ...getSeries(db, userId, kind).map(({ title, days, startMin, endMin }) => ({ title, days, startMin, endMin })),
    ...db.prepare(`SELECT title, "start", "end" FROM events WHERE user_id = ? AND source = 'wizard' AND kind = ? AND raw IS NULL ORDER BY "start", id`).all(userId, kind),
  ];
  return {
    currentStep: r?.current_step ?? 1,
    status: r?.status ?? "in_progress",
    stepsDone: parse<number[]>(r?.steps_done ?? "[]", []),
    data: {
      essentials: {
        rules: (db.prepare("SELECT match_kind, match_value, calendar_id, essential FROM essential_rules WHERE user_id = ? ORDER BY rowid").all(userId) as { match_kind: string; match_value: string; calendar_id: string | null; essential: number }[])
          .map((x) => ({ kind: x.match_kind, value: x.match_value, calendarId: x.calendar_id, essential: x.essential === 1 })),
        events: evs("event"),
      },
      mealsSleep: { sleep: st.sleep ?? null, routines: st.routines ?? {} },
      tasks: {
        blocks: (db.prepare("SELECT kind, label, days, start_min, end_min, max_block_min, sources FROM task_blocks WHERE user_id = ? ORDER BY rowid").all(userId) as { kind: string; label: string; days: string; start_min: number; end_min: number; max_block_min: number; sources: string }[])
          .map((b) => ({ kind: b.kind, label: b.label, days: parse(b.days, []), startMin: b.start_min, endMin: b.end_min, maxBlockMin: b.max_block_min, sources: parse(b.sources, []) })),
      },
      obligations: { events: evs("obligation") },
      goals: { goals: listGoals(db, userId), freeFloorMin: getProfile(db, userId).freeFloorMin },
    },
  };
}
