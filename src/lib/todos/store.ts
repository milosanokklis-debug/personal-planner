import type { Db } from "@/lib/db";

export type TodoSource = "manual" | "email" | "canvas" | "maintenance" | "agent";
export type SourceTodoInput = { source: TodoSource; sourceRef: string | null; title: string; dueAt?: string; estimateMin?: number; area?: string };

export function upsertSourceTodo(_db: Db, _userId: string, _t: SourceTodoInput): string | undefined { return undefined; }
export function logTask(_db: Db, _userId: string, _todoId: string, _kind: string, _estimateMin: number, _actualMin: number): void {}
