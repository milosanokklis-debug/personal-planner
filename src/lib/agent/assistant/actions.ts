import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { DEFAULT_TZ } from "@/lib/memory";
import { setProfile } from "@/lib/memory/profile";
import { localDate, zonedToUtc } from "@/lib/planner/slots";
import { createGoal } from "@/lib/goals";
import { parseFrequency, type GoalKind } from "@/lib/goals/schema";

const TZ = DEFAULT_TZ;
export const MAX_ACTIONS = 10;
const MAX_TITLE = 120;
const MAX_TEXT = 500;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/;
const ROUTINES = ["sleep", "breakfast", "lunch", "dinner", "shower", "workout"] as const;
const MAX_SPAN_MS = 24 * 3600_000;

export type Applied = { type: string; summary: string };
export type Rejected = { type: string; reason: string };
export type ApplyResult = { applied: Applied[]; rejected: Rejected[]; days: string[] };

type Obj = Record<string, unknown>;
class Reject extends Error {}
const no = (m: string): never => {
  throw new Reject(m);
};
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

const str = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string" || !v.trim() || v.length > max) return no(`invalid ${what}`);
  return v.trim();
};
const iso = (v: unknown, what: string): string => {
  if (typeof v !== "string" || !ISO_Z.test(v) || Number.isNaN(Date.parse(v))) return no(`invalid ${what}`);
  const t = Date.parse(v);
  if (t < Date.now() - 7 * 864e5 || t > Date.now() + 365 * 864e5) return no(`${what} out of range`);
  return new Date(t).toISOString();
};
const hhmm = (v: unknown, what: string): string => (typeof v === "string" && HHMM.test(v) ? v : no(`invalid ${what}`));
const intIn = (v: unknown, lo: number, hi: number, what: string): number =>
  typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : no(`invalid ${what}`);
const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

export const etDate = (d: Date): string => localDate(d.getTime(), TZ);
const etHhmm = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
function etToUtc(date: string, time: string): string | undefined {
  if (!DATE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) return undefined;
  const ms = zonedToUtc(date, time, TZ);
  // Round-trip check: a wall-clock time inside a DST gap maps to a different local time, so reject it.
  return localDate(ms, TZ) === date && etHhmm.format(new Date(ms)) === time ? new Date(ms).toISOString() : undefined;
}
/** ET dates touched by [start, end], capped. */
function datesOf(start: string, end: string): string[] {
  const out = new Set<string>();
  for (let t = Date.parse(start); t < Date.parse(end) + 3600_000 && out.size < 3; t += 3600_000 * 6) out.add(etDate(new Date(Math.min(t, Date.parse(end)))));
  out.add(etDate(new Date(end)));
  return [...out];
}
const nextDays = (n: number): string[] => Array.from({ length: n }, (_, i) => etDate(new Date(Date.now() + i * 864e5)));

function owned(db: Db, table: "planned_sessions" | "todos", userId: string, id: unknown): string {
  const i = str(id, 80, "id");
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND user_id=?`).get(i, userId)) return no("not found");
  return i;
}
const sessionDays = (db: Db, userId: string, id: string): string[] => {
  const s = db.prepare(`SELECT "start", "end" FROM planned_sessions WHERE id=? AND user_id=?`).get(id, userId) as { start: string; end: string };
  return datesOf(s.start, s.end);
};

function applyOne(db: Db, userId: string, a: Obj): { summary: string; days: string[] } {
  const type = a.type;
  const now = new Date().toISOString();
  switch (type) {
    case "add_fixed_commitment": {
      const title = str(a.title, MAX_TITLE, "title");
      const start = iso(a.start, "start");
      const end = iso(a.end, "end");
      if (Date.parse(end) <= Date.parse(start)) no("end must be after start");
      if (Date.parse(end) - Date.parse(start) > MAX_SPAN_MS) no("too long");
      const id = randomUUID();
      db.prepare(
        `INSERT INTO planned_sessions(id,user_id,title,"start","end",locked,source,category) VALUES(?,?,?,?,?,1,'user','fixed')`,
      ).run(id, userId, title, start, end);
      const clash = db
        .prepare(
          `SELECT title FROM planned_sessions WHERE user_id=? AND locked=1 AND id<>? AND "start"<? AND "end">? UNION ALL SELECT title FROM events WHERE user_id=? AND "start"<? AND "end">? LIMIT 5`,
        )
        .all(userId, id, end, start, userId, end, start) as { title: string }[];
      // clearStaleNotes may wipe a conflict note right away, so overlaps are reported in the summary only.
      const overlap = clash.length ? ` (overlaps: ${clash.map((c) => c.title).join(", ")})` : "";
      return { summary: `Added "${title}"${overlap}`, days: datesOf(start, end) };
    }
    case "clear_range": {
      // APPROVED exception: writes a locked, category-free block, only for a date/time range the owner stated.
      const date = typeof a.date === "string" ? a.date : "";
      const from = hhmm(a.from, "from");
      const to = hhmm(a.to, "to");
      const reason = str(a.reason, MAX_TEXT, "reason");
      if (mins(to) <= mins(from)) no("end must be after start");
      const start = etToUtc(date, from);
      const end = etToUtc(date, to);
      if (!start || !end) return no("invalid date");
      if (Date.parse(end) < Date.now() - 7 * 864e5 || Date.parse(start) > Date.now() + 365 * 864e5) return no("date out of range");
      db.prepare(
        `INSERT INTO planned_sessions(id,user_id,title,"start","end",locked,source,category) VALUES(?,?,?,?,?,1,'user','free')`,
      ).run(randomUUID(), userId, reason.slice(0, MAX_TITLE), start, end);
      return { summary: `Cleared ${date} ${from}-${to}`, days: [date] };
    }
    case "set_routine": {
      const name = ROUTINES.find((r) => r === a.name) ?? no("unknown routine");
      const start = hhmm(a.window_start, "window_start");
      const end = hhmm(a.window_end, "window_end");
      const dur = intIn(a.duration_min, 5, 960, "duration_min");
      if (name !== "sleep" && mins(end) <= mins(start)) no("window end must be after start");
      let perWeek: number | undefined;
      if (a.days !== undefined) {
        if (!Array.isArray(a.days) || a.days.length > 7) no("invalid days");
        const days = (a.days as unknown[]).map((d) => intIn(d, 0, 6, "days"));
        perWeek = new Set(days).size;
      }
      const patch =
        name === "sleep"
          ? { sleep: { start, end, minHours: dur / 60 } }
          : { routines: { [name]: { start, end, minMin: dur, ...(perWeek !== undefined && name === "workout" ? { perWeek } : {}) } } };
      try {
        setProfile(db, userId, patch);
      } catch {
        return no("invalid routine");
      }
      return { summary: `Updated ${name}`, days: nextDays(7) };
    }
    case "add_task": {
      const title = str(a.title, 200, "title");
      const due = a.due_at === undefined || a.due_at === null ? null : iso(a.due_at, "due_at");
      const est = a.estimate_min === undefined ? null : intIn(a.estimate_min, 5, 1440, "estimate_min");
      db.prepare("INSERT INTO todos(id,user_id,title,due,due_at,estimate_min) VALUES(?,?,?,?,?,?)").run(randomUUID(), userId, title, due, due, est);
      return { summary: `Added task "${title}"`, days: due ? [etDate(new Date(due))] : nextDays(1) };
    }
    case "update_task": {
      const id = owned(db, "todos", userId, a.id);
      const sets: string[] = [];
      const vals: unknown[] = [];
      const old = (db.prepare("SELECT COALESCE(due_at, due) d FROM todos WHERE id=? AND user_id=?").get(id, userId) as { d: string | null }).d;
      const days: string[] = [];
      if (a.title !== undefined) { sets.push("title=?"); vals.push(str(a.title, 200, "title")); }
      if (a.due_at !== undefined) {
        const due = a.due_at === null ? null : iso(a.due_at, "due_at");
        sets.push("due_at=?", "due=?");
        vals.push(due, due);
        if (old) days.push(etDate(new Date(old)));
        if (due) days.push(etDate(new Date(due)));
      }
      if (a.estimate_min !== undefined) { sets.push("estimate_min=?"); vals.push(intIn(a.estimate_min, 5, 1440, "estimate_min")); }
      if (!sets.length) no("nothing to update");
      db.prepare(`UPDATE todos SET ${sets.join(",")}, updated_at=? WHERE id=? AND user_id=?`).run(...vals, now, id, userId);
      if (!days.length && old) days.push(etDate(new Date(old)));
      return { summary: "Updated task", days: days.length ? days : nextDays(1) };
    }
    case "lock_session":
    case "unlock_session": {
      const id = owned(db, "planned_sessions", userId, a.id);
      db.prepare("UPDATE planned_sessions SET locked=?, updated_at=? WHERE id=? AND user_id=?").run(type === "lock_session" ? 1 : 0, now, id, userId);
      return { summary: type === "lock_session" ? "Locked a session" : "Unlocked a session", days: sessionDays(db, userId, id) };
    }
    case "add_goal": {
      const KINDS: GoalKind[] = ["personal", "necessity", "job", "work", "homework", "gym", "other"];
      const title = str(a.title, MAX_TITLE, "title");
      const kind = KINDS.find((k) => k === a.kind) ?? "personal";
      const duration = typeof a.duration_min === "number" && Number.isFinite(a.duration_min) ? Math.min(720, Math.max(5, Math.round(a.duration_min))) : null;
      const priority = typeof a.priority === "number" && Number.isFinite(a.priority) ? Math.min(3, Math.max(0, Math.round(a.priority))) : 0;
      const frequency = typeof a.frequency === "string" && parseFrequency(a.frequency) ? a.frequency : null;
      const deadline = typeof a.deadline === "string" && DATE.test(a.deadline) && !Number.isNaN(Date.parse(`${a.deadline}T00:00:00Z`)) ? a.deadline : null;
      const notes = typeof a.notes === "string" && a.notes.length <= 1000 ? a.notes : null;
      createGoal(db, userId, { kind, title, notes, duration_min: duration, frequency, deadline, priority });
      const bits = [`kind ${kind}`, duration === null ? "no duration" : `${duration} min`, `priority ${priority}`, frequency ? `frequency ${frequency}` : "no frequency"];
      if (deadline) bits.push(`deadline ${deadline}`);
      return { summary: `Added goal "${title}" (${bits.join(", ")})`, days: nextDays(7) };
    }
    default:
      return no("unknown action type");
  }
}

/** Validates and applies each action on its own; a rejected action writes nothing and never blocks its siblings. */
export function applyActions(db: Db, userId: string, actions: unknown): ApplyResult {
  const out: ApplyResult = { applied: [], rejected: [], days: [] };
  const list = Array.isArray(actions) ? actions : [];
  const days = new Set<string>();
  list.forEach((raw, i) => {
    const type = isObj(raw) && typeof raw.type === "string" ? raw.type.slice(0, 40) : "unknown";
    if (i >= MAX_ACTIONS) return void out.rejected.push({ type, reason: "too many actions" });
    if (!isObj(raw)) return void out.rejected.push({ type, reason: "invalid action" });
    try {
      const r = db.transaction(() => applyOne(db, userId, raw))();
      out.applied.push({ type, summary: r.summary });
      for (const d of r.days) days.add(d);
    } catch (e) {
      out.rejected.push({ type, reason: e instanceof Reject ? e.message : "could not apply" });
    }
  });
  out.days = [...days].sort();
  return out;
}

/** Defensive parse of the model's raw text into {reply, actions}; plain text becomes a reply with no actions. */
export function parseModelText(text: string): { reply: string; actions: unknown[] } {
  const t = text.trim();
  const candidates = [t.replace(/^```(?:json)?\s*|\s*```$/g, ""), t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)];
  for (const c of candidates) {
    try {
      const v: unknown = JSON.parse(c);
      if (isObj(v) && typeof v.reply === "string") return { reply: v.reply.slice(0, 4000), actions: Array.isArray(v.actions) ? v.actions : [] };
    } catch {
      /* try next */
    }
  }
  return { reply: t.slice(0, 4000) || "Sorry, I could not produce a reply.", actions: [] };
}
