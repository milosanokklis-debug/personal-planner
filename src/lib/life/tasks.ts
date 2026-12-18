import type { Db } from "@/lib/db";
import { etDay } from "@/lib/streaks/logic";
import { createTodo, setDone, validateTodoInput } from "@/lib/todos";

import { addDays } from "./calendar";

/** One of the user's todos as the life side shows it; `due` is a YYYY-MM-DD day or null. */
export type Task = { id: string; title: string; due: string | null; priority: number | null; done: boolean };
export type TaskResult = { ok: true } | { ok: false; error: string };

const NOT_FOUND: TaskResult = { ok: false, error: "Task not found" };
const DONE_SHOWN = 50;

/** True for a real calendar day in YYYY-MM-DD form (rejects 2026-02-31). */
export function isDay(v: unknown): v is string {
  return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00.000Z`)) && addDays(v, 0) === v;
}

/** 0 overdue, 1 due today, 2 later, 3 undated, 4 done. */
export function taskRank(t: Task, today: string): number {
  if (t.done) return 4;
  if (!t.due) return 3;
  return t.due < today ? 0 : t.due === today ? 1 : 2;
}

type Row = { id: string; title: string; due: string | null; priority: number | null; done_at: string | null; created_at: string };

/**
 * The user's open tasks (an original already carried to a later day is hidden behind its copy) and the most
 * recently done ones: overdue, today, later, undated, then done; by due day, then priority high first.
 */
export function listTasks(db: Db, userId: string, { today }: { today: string }): Task[] {
  const rows = db.prepare(
    `SELECT id, title, due, priority, done_at, created_at FROM todos t
     WHERE user_id = ? AND (
       (done_at IS NULL AND NOT EXISTS (SELECT 1 FROM todos c WHERE c.user_id = t.user_id AND c.carried_from = t.id))
       OR id IN (SELECT id FROM todos WHERE user_id = ? AND done_at IS NOT NULL ORDER BY done_at DESC LIMIT ?)
     )`,
  ).all(userId, userId, DONE_SHOWN) as Row[];
  const doneAt = new Map(rows.map((r) => [r.id, r.done_at ?? ""]));
  const created = new Map(rows.map((r) => [r.id, r.created_at]));
  return rows
    .map((r) => ({ id: r.id, title: r.title, due: r.due, priority: r.priority, done: r.done_at !== null }))
    .sort((a, b) =>
      taskRank(a, today) - taskRank(b, today) ||
      (a.done ? doneAt.get(b.id)!.localeCompare(doneAt.get(a.id)!) : 0) ||
      (a.due ?? "").localeCompare(b.due ?? "") ||
      (b.priority ?? 0) - (a.priority ?? 0) ||
      created.get(a.id)!.localeCompare(created.get(b.id)!),
    );
}

/** Adds a manual task; the title is trimmed and must be 1-200 characters, `due` a real day or absent. */
export function addTask(db: Db, userId: string, input: { title: unknown; due?: unknown }): TaskResult {
  const v = validateTodoInput({ title: input.title, due: input.due ?? null });
  if (!v.ok) return { ok: false, error: v.error };
  createTodo(db, userId, v.value);
  return { ok: true };
}

/** Marks the user's task done or open again; another user's id is not found. */
export function completeTask(db: Db, userId: string, id: string, done: boolean): TaskResult {
  return setDone(db, userId, id, done) ? { ok: true } : NOT_FOUND;
}

/** The last minute of `day` in America/New_York, the deadline createTodo stores for a date-only due. */
function dueAtOf(day: string): string {
  const next = addDays(day, 1);
  const edt = Date.parse(`${next}T04:00:00Z`);
  const midnight = etDay(new Date(edt).toISOString()) === next ? edt : edt + 3_600_000;
  return new Date(midnight - 60_000).toISOString();
}

/** Moves the user's task to `due` (a real day) or clears its date with null; sets due_at like createTodo. */
export function rescheduleTask(db: Db, userId: string, id: string, due: unknown): TaskResult {
  if (due !== null && !isDay(due)) return { ok: false, error: "Date must be a real day, YYYY-MM-DD" };
  const r = db
    .prepare("UPDATE todos SET due = ?, due_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND user_id = ?")
    .run(due, due && dueAtOf(due), id, userId);
  return r.changes ? { ok: true } : NOT_FOUND;
}
