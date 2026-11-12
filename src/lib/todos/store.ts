import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

type TodoSource = "manual" | "email" | "canvas" | "maintenance" | "agent";
type SourceTodoInput = { source: TodoSource; sourceRef: string | null; title: string; dueAt?: string; estimateMin?: number; area?: string };

const SOURCES = ["manual", "email", "canvas", "maintenance", "agent"];
const posInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

export function upsertSourceTodo(db: Db, userId: string, t: SourceTodoInput): string {
  if (!SOURCES.includes(t.source)) throw new Error("invalid source");
  if (t.sourceRef !== null && (typeof t.sourceRef !== "string" || !t.sourceRef.trim())) throw new Error("invalid sourceRef");
  const row = db.prepare(
    `INSERT INTO todos(id,user_id,source,source_ref,title,due_at,estimate_min,area) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id,source,source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET
       title=excluded.title, due_at=COALESCE(excluded.due_at, todos.due_at),
       estimate_min=COALESCE(excluded.estimate_min, todos.estimate_min), area=COALESCE(excluded.area, todos.area),
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
     RETURNING id`,
  ).get(randomUUID(), userId, t.source, t.sourceRef, t.title, t.dueAt ?? null, t.estimateMin ?? null, t.area ?? null) as { id: string };
  return row.id;
}
export function logTask(db: Db, userId: string, todoId: string, kind: string, estimateMin: number, actualMin: number): void {
  if (!posInt(estimateMin) || !posInt(actualMin)) throw new Error("estimate and actual must be positive integers");
  if (!db.prepare("SELECT 1 FROM todos WHERE id=? AND user_id=?").get(todoId, userId)) throw new Error("todo not found");
  db.prepare("INSERT INTO task_log(id,user_id,todo_id,kind,estimate_min,actual_min) VALUES(?,?,?,?,?,?)")
    .run(randomUUID(), userId, todoId, kind, estimateMin, actualMin);
}
