import { randomUUID } from "node:crypto";
import type { openDb } from "@/lib/db";
import { recomputeStreaks } from "@/lib/streaks";
import { etDay } from "@/lib/streaks/logic";

type Db = ReturnType<typeof openDb>;

export type TodoRow = {
  id: string;
  user_id: string;
  session_id: string | null;
  goal_id: string | null;
  title: string;
  done_at: string | null;
  due: string | null;
  carried_from: string | null;
  explainer: string | null;
  link_url: string | null;
  priority: number | null;
  source: string;
  due_at: string | null;
};
export type TodayGroup = {
  key: string;
  title: string;
  session: { id: string; title: string; start: string; end: string } | null;
  todos: TodoRow[];
};
export type TodayView = { today: string; groups: TodayGroup[] };

type Candidate = TodoRow & { created_at: string; session_start: string | null };

const validDay = (iso: string | null | undefined): string | null => {
  if (!iso || Number.isNaN(Date.parse(iso))) return null;
  try {
    return etDay(iso);
  } catch {
    return null;
  }
};

/** True when an unscheduled to-do belongs to ET day `day`: due_at, else due (noon-ish), else creation. Never throws. */
export function unscheduledBelongsToDay(t: { due_at: string | null; due: string | null; created_at: string }, day: string): boolean {
  return unscheduledDay(t) === day;
}

/** The one ET day a to-do belongs to, used by both carry-over and the view filter. */
function unscheduledDay(t: { due_at: string | null; due: string | null; created_at: string; session_start?: string | null; carried_from?: string | null }): string | null {
  if (t.carried_from && t.due) return t.due; // a carried copy lives on its carry day; its due_at is the original's
  return validDay(t.due_at) ?? (t.due ? validDay(`${t.due}T17:00:00Z`) ?? t.due : null) ?? validDay(t.session_start) ?? validDay(t.created_at);
}

/** Deadline instant for a date-only due: the last minute of that ET day, so the planner treats it as end of day. */
const dueAtOf = (day: string | null): string | null =>
  day ? new Date(Date.parse(etMidnightISO(new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))) - 60_000).toISOString() : null;

/** Copy each unfinished, uncopied to-do from before today onto today. Returns copies made. */
export function carryOver(db: Db, userId: string, today: string): number {
  const rows = db
    .prepare(
      `SELECT t.*, s."start" AS session_start FROM todos t
       LEFT JOIN planned_sessions s ON s.id=t.session_id AND s.user_id=t.user_id
       LEFT JOIN goals g ON g.id=t.goal_id AND g.user_id=t.user_id
       WHERE t.user_id=? AND t.done_at IS NULL
         AND (t.goal_id IS NULL OR g.active=1)
         AND NOT EXISTS (SELECT 1 FROM todos c WHERE c.user_id=t.user_id AND c.carried_from=t.id)`,
    )
    .all(userId) as Candidate[];
  const old = rows.filter((t) => (unscheduledDay(t) ?? today) < today);
  const ins = db.prepare(
    `INSERT INTO todos(id,user_id,goal_id,title,due,carried_from,explainer,link_url,priority,source,due_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
  );
  db.transaction(() => {
    for (const t of old) ins.run(randomUUID(), userId, t.goal_id, t.title, today, t.id, t.explainer, t.link_url, t.priority, t.source, t.due_at ?? dueAtOf(t.due));
  })();
  return old.length;
}

import { dueGroupFor } from "./due-group";

export function getTodayView(db: Db, userId: string, now: Date): TodayView {
  const today = etDay(now.toISOString());
  carryOver(db, userId, today);
  const sessions = (
    db.prepare(`SELECT id,title,"start","end" FROM planned_sessions WHERE user_id=? AND status <> 'skipped' AND (category IS NULL OR category IN ('task','project')) ORDER BY "start"`).all(userId) as {
      id: string;
      title: string;
      start: string;
      end: string;
    }[]
  ).filter((s) => etDay(s.start) === today);
  const todos = db
    .prepare("SELECT * FROM todos WHERE user_id=? ORDER BY created_at, rowid")
    .all(userId) as (TodoRow & { created_at: string })[];
  const groups: TodayGroup[] = sessions.map((s) => ({
    key: s.id,
    title: s.title,
    session: s,
    todos: todos.filter((t) => t.session_id === s.id),
  }));
  const copied = new Set(todos.map((t) => t.carried_from).filter((x): x is string => x !== null));
  const visible = todos.filter(
    (t) =>
      !t.session_id &&
      (t.carried_from
        ? (t.due ?? "") >= today
        : !t.done_at && !copied.has(t.id) && (unscheduledDay(t) ?? "") >= today),
  );
  const byKey = new Map<string, TodayGroup>();
  for (const t of visible) {
    const g = dueGroupFor(t);
    const cur = byKey.get(g.key) ?? { key: g.key, title: g.title, session: null, todos: [] };
    cur.todos.push(t);
    byKey.set(g.key, cur);
  }
  const loose = [...byKey.values()].sort((a, b) => (a.key === "no-due" ? 1 : b.key === "no-due" ? -1 : a.key.localeCompare(b.key)));
  groups.push(...loose);
  return { today, groups };
}

export type DaySession = { id: string; title: string; start: string; end: string; status: string; /** Planner kind: task, project, routine or free (absent on the "Anytime" group). */ category?: string | null; todos: TodoRow[] };

/** UTC ISO instant of ET midnight starting dayISO (DST-correct; midnight is 04:00Z in EDT, 05:00Z in EST). */
function etMidnightISO(dayISO: string): string {
  const edt = Date.parse(`${dayISO}T04:00:00Z`);
  return new Date(etDay(new Date(edt).toISOString()) === dayISO ? edt : edt + 3_600_000).toISOString();
}

/** Read-only: the user's non-skipped sessions starting on dayISO (ET), each with its to-dos. No carryOver. */
export function getSessionsWithTodos(db: Db, userId: string, dayISO: string): DaySession[] {
  const lo = etMidnightISO(dayISO);
  const hi = etMidnightISO(new Date(Date.parse(`${dayISO}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10));
  const sessions = db
    .prepare(
      `SELECT id,title,"start","end",status,category FROM planned_sessions WHERE user_id=? AND status <> 'skipped' AND "start" >= ? AND "start" < ? AND (category IS NULL OR category IN ('task','project','routine','free')) ORDER BY "start"`,
    )
    .all(userId, lo, hi) as Omit<DaySession, "todos">[];
  const anytime = (
    db.prepare("SELECT * FROM todos WHERE user_id=? AND session_id IS NULL AND done_at IS NULL ORDER BY created_at, rowid").all(userId) as (TodoRow & {
      created_at: string;
    })[]
  ).filter((t) => unscheduledBelongsToDay(t, dayISO));
  const tail: DaySession[] = anytime.length
    ? (() => {
        const last = new Date(Date.parse(hi) - 1).toISOString();
        return [{ id: "anytime", title: "Anytime today", start: last, end: last, status: "planned", todos: anytime }];
      })()
    : [];
  if (!sessions.length) return tail;
  const marks = sessions.map(() => "?").join(",");
  const todos = db
    .prepare(`SELECT * FROM todos WHERE user_id=? AND session_id IN (${marks}) ORDER BY created_at, rowid`)
    .all(userId, ...sessions.map((s) => s.id)) as TodoRow[];
  return [...sessions.map((s) => ({ ...s, todos: todos.filter((t) => t.session_id === s.id) })), ...tail];
}

const STR = (v: unknown, max: number) => typeof v === "string" && v.length >= 1 && v.length <= max;

/** True for a real calendar date in YYYY-MM-DD form (rejects e.g. 2026-02-30). */
function isCalendarDate(v: unknown): boolean {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const [y, m, d] = v.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

export type TodoInput = {
  title: string;
  goal_id: string | null;
  session_id: string | null;
  priority: number | null;
  explainer: string | null;
  link_url: string | null;
  due: string | null;
};

export function validateTodoInput(
  b: Record<string, unknown>,
): { ok: true; value: TodoInput } | { ok: false; error: string } {
  const nul = (v: unknown) => v === undefined || v === null;
  const title = typeof b.title === "string" ? b.title.trim() : b.title;
  if (!STR(title, 200)) return { ok: false, error: "title must be 1-200 chars" };
  if (!nul(b.priority) && !(Number.isInteger(b.priority) && (b.priority as number) >= 0 && (b.priority as number) <= 3))
    return { ok: false, error: "priority must be an integer 0-3" };
  if (!nul(b.explainer) && !(typeof b.explainer === "string" && b.explainer.length <= 500))
    return { ok: false, error: "explainer must be at most 500 chars" };
  if (!nul(b.link_url)) {
    if (typeof b.link_url === "string" && b.link_url.length > 2000) return { ok: false, error: "link_url must be at most 2000 chars" };
    let ok = false;
    try {
      ok = typeof b.link_url === "string" && /^https?:\/\//i.test(b.link_url) && ["http:", "https:"].includes(new URL(b.link_url).protocol);
    } catch {
      ok = false;
    }
    if (!ok) return { ok: false, error: "link_url must be http or https" };
  }
  if (!nul(b.due) && !isCalendarDate(b.due)) return { ok: false, error: "due must be a real date, YYYY-MM-DD" };
  for (const k of ["goal_id", "session_id"])
    if (!nul(b[k]) && !STR(b[k], 100)) return { ok: false, error: `${k} must be a string` };
  return {
    ok: true,
    value: {
      title: title as string,
      goal_id: (b.goal_id as string) ?? null,
      session_id: (b.session_id as string) ?? null,
      priority: (b.priority as number) ?? null,
      explainer: (b.explainer as string) ?? null,
      link_url: (b.link_url as string) ?? null,
      due: (b.due as string) ?? null,
    },
  };
}

/** Insert a to-do; returns null when goal/session do not belong to the user. */
export function createTodo(db: Db, userId: string, v: TodoInput): TodoRow | null {
  if (v.goal_id && !db.prepare("SELECT 1 FROM goals WHERE id=? AND user_id=?").get(v.goal_id, userId)) return null;
  if (v.session_id && !db.prepare("SELECT 1 FROM planned_sessions WHERE id=? AND user_id=?").get(v.session_id, userId))
    return null;
  const id = randomUUID();
  db.prepare(
    "INSERT INTO todos(id,user_id,session_id,goal_id,title,due,explainer,link_url,priority,due_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).run(id, userId, v.session_id, v.goal_id, v.title, v.due, v.explainer, v.link_url, v.priority, dueAtOf(v.due));
  return db.prepare("SELECT * FROM todos WHERE id=? AND user_id=?").get(id, userId) as TodoRow;
}

/** Set or clear done_at, then recompute streaks. Returns null when not the user's to-do. */
export function setDone(db: Db, userId: string, id: string, done: boolean) {
  return db.transaction(() => {
    const cur = db.prepare("SELECT done_at FROM todos WHERE id=? AND user_id=?").get(id, userId) as
      | { done_at: string | null }
      | undefined;
    if (!cur) return null;
    // Re-marking an already-done to-do keeps its original completion time.
    const doneAt = done ? (cur.done_at ?? new Date().toISOString()) : null;
    const r = db
      .prepare("UPDATE todos SET done_at=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND user_id=?")
      .run(doneAt, id, userId);
    if (!r.changes) return null;
    recomputeStreaks(db, userId, etDay(new Date().toISOString()));
    return {
      todo: db.prepare("SELECT * FROM todos WHERE id=? AND user_id=?").get(id, userId) as TodoRow,
      streak: db.prepare("SELECT * FROM streaks WHERE user_id=? AND goal_id IS NULL").get(userId),
    };
  })();
}
