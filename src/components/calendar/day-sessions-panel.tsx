"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { formatTime } from "@/components/calendar/layout";
import { PlannerRunButton } from "@/components/todo/planner-run-button";
import { TodoItem } from "@/components/todo/todo-item";
import { CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { DaySession, TodoRow } from "@/lib/todos";

/** Sessions planned for the day, with their to-dos (optimistic toggle). */
export function DaySessionsPanel({ sessions }: { sessions: DaySession[] }) {
  const router = useRouter();
  const [doneOverride, setDoneOverride] = React.useState<Record<string, string | null>>({});
  const [error, setError] = React.useState<string | null>(null);
  const [retry, setRetry] = React.useState<TodoRow | null>(null);
  const inflight = React.useRef(new Set<string>());

  const sorted = React.useMemo(
    () => [...sessions].sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
    [sessions],
  );
  const [seen, setSeen] = React.useState(sessions);
  if (seen !== sessions) {
    setSeen(sessions);
    setDoneOverride({});
  }
  const view = (t: TodoRow): TodoRow => (t.id in doneOverride ? { ...t, done_at: doneOverride[t.id] } : t);

  async function toggle(todo: TodoRow) {
    if (inflight.current.has(todo.id)) return;
    const current = view(todo);
    const done = !current.done_at;
    const original = current.done_at;
    setError(null);
    setRetry(null);
    inflight.current.add(todo.id);
    setDoneOverride((o) => ({ ...o, [todo.id]: done ? new Date().toISOString() : null }));
    try {
      const res = await fetch(`/api/todos/${todo.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ done }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      setDoneOverride((o) => ({ ...o, [todo.id]: original }));
      setError(`Could not update "${todo.title}". Try again.`);
      setRetry(todo);
      return;
    } finally {
      inflight.current.delete(todo.id);
    }
    router.refresh();
  }

  return (
    <section role="region" aria-label="Sessions and to-dos" className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-surface p-4">
      <CardHeader>
        <CardTitle className="text-lg">Sessions and to-dos</CardTitle>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        {error ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger px-3 py-2 text-md text-danger">
            <span>{error}</span>
            {retry ? (
              <button type="button" className="min-h-10 rounded-md border border-danger px-3 font-medium" onClick={() => void toggle(retry)}>
                Retry
              </button>
            ) : null}
          </div>
        ) : null}
        {sorted.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <CardDescription>No sessions planned</CardDescription>
            <PlannerRunButton />
          </div>
        ) : (
          sorted.map((s) => (
            <div key={s.id} className="flex min-w-0 flex-col gap-2">
              <div className="flex min-w-0 flex-col">
                <h4 className="text-body font-medium break-words">{s.title}</h4>
                <p className="text-sm text-muted">
                  {formatTime(s.start)} – {formatTime(s.end)}
                </p>
              </div>
              {s.todos.length > 0 ? (
                <ul className="flex flex-col gap-2">
                  {s.todos.map((t) => (
                    <TodoItem key={t.id} todo={view(t)} onToggle={toggle} />
                  ))}
                </ul>
              ) : null}
            </div>
          ))
        )}
      </CardContent>
    </section>
  );
}
