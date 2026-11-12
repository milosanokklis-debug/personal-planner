import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type TodoSource = "manual" | "email" | "canvas" | "maintenance" | "agent";
export type SourceTodoInput = { source: TodoSource; sourceRef: string | null; title: string; dueAt?: string; estimateMin?: number; area?: string };

export function upsertSourceTodo(db: Db, userId: string, t: SourceTodoInput): string | undefined {
  const args = [t.source, t.sourceRef, t.title, t.dueAt ?? null, t.estimateMin ?? null, t.area ?? null];
  const id = randomUUID();
  if (t.sourceRef === null) {
    db.prepare("INSERT INTO todos(id,user_id,source,source_ref,title,due_at,estimate_min,area) VALUES(?,?,?,?,?,?,?,?)").run(id, userId, ...args);
    return id;
  }
  db.prepare(
    `INSERT INTO todos(id,user_id,source,source_ref,title,due_at,estimate_min,area) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(user_id,source,source_ref) WHERE source_ref IS NOT NULL DO UPDATE SET
       title=excluded.title, due_at=excluded.due_at, estimate_min=excluded.estimate_min, area=excluded.area,
       updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(id, userId, ...args);
  return (db.prepare("SELECT id FROM todos WHERE user_id=? AND source=? AND source_ref=?").get(userId, t.source, t.sourceRef) as { id: string } | undefined)?.id;
}
export function logTask(db: Db, userId: string, todoId: string, kind: string, estimateMin: number, actualMin: number): void {
  db.prepare("INSERT INTO task_log(id,user_id,todo_id,kind,estimate_min,actual_min) VALUES(?,?,?,?,?,?)")
    .run(randomUUID(), userId, todoId, kind, estimateMin, actualMin);
}
