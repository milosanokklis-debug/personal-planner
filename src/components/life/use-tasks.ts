"use client";

import { useOptimistic, useState, useTransition } from "react";

import { addTaskAction, completeTaskAction, rescheduleTaskAction } from "@/app/(life)/life/actions";
import type { Task, TaskResult } from "@/lib/life/tasks";

type Change = { id: string; patch: Partial<Task> } | { add: Task };

const FAILED: TaskResult = { ok: false, error: "Couldn't save the task. Try again." };

/** The tasks with pending changes applied; a failed change reverts and leaves its message in `errors[id]` ("add" for a new task). */
export function useTasks(tasks: Task[]) {
  const [shown, apply] = useOptimistic(tasks, (list: Task[], c: Change) =>
    "add" in c ? [c.add, ...list] : list.map((t) => (t.id === c.id ? { ...t, ...c.patch } : t)),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [, startTransition] = useTransition();

  function run(key: string, change: Change, action: () => Promise<TaskResult>) {
    setErrors((e) => {
      const next = { ...e };
      delete next[key];
      return next;
    });
    startTransition(async () => {
      apply(change);
      const r = await action().catch((e: unknown) => {
        console.error(`life tasks: ${key} failed`, e);
        return FAILED;
      });
      if (!r.ok) setErrors((e) => ({ ...e, [key]: r.error }));
    });
  }

  return {
    tasks: shown,
    errors,
    add: (title: string) =>
      run("add", { add: { id: `pending:${crypto.randomUUID()}`, title, due: null, priority: null, done: false } }, () => addTaskAction({ title })),
    complete: (id: string, done: boolean) => run(id, { id, patch: { done } }, () => completeTaskAction(id, done)),
    reschedule: (id: string, due: string | null) => run(id, { id, patch: { due } }, () => rescheduleTaskAction(id, due)),
  };
}
