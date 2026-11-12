"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { didStreakIncrease } from "@/components/streak/helpers";
import { StreakWidget, type GoalStreak } from "@/components/streak/streak-widget";
import type { TodoRow } from "@/lib/todos";
import { GroupHeader } from "./group-header";
import { applyOptimisticDone, doneCount, remainingCount, type TodoGroup } from "./helpers";
import { QuickAdd } from "./quick-add";
import { TodoItem } from "./todo-item";

export type StreakInfo = { current: number; best: number; freezeUsed: boolean };

function setDoneAt(groups: TodoGroup[], id: string, doneAt: string | null): TodoGroup[] {
  return groups.map((g) => ({ ...g, todos: g.todos.map((t) => (t.id === id ? { ...t, done_at: doneAt } : t)) }));
}

function addLoose(groups: TodoGroup[], todo: TodoRow): TodoGroup[] {
  if (groups.some((g) => g.todos.some((t) => t.id === todo.id))) return groups;
  if (groups.some((g) => g.kind === "unscheduled"))
    return groups.map((g) => (g.kind === "unscheduled" ? { ...g, todos: [...g.todos, todo] } : g));
  return [...groups, { key: "unscheduled", kind: "unscheduled", title: "Unscheduled", timeRange: null, todos: [todo] }];
}

export function TodoView({
  initialGroups,
  streak,
  goalStreaks,
  renderSessionActions,
}: {
  initialGroups: TodoGroup[];
  streak: StreakInfo;
  goalStreaks: GoalStreak[];
  /** Optional slot for per-session actions (e.g. accept/reject), wired by another part. */
  renderSessionActions?: (group: TodoGroup) => React.ReactNode;
}) {
  const router = useRouter();
  const [groups, setGroups] = React.useState(initialGroups);
  // Re-sync from the server when router.refresh() delivers new props.
  const [seen, setSeen] = React.useState(initialGroups);
  if (seen !== initialGroups) {
    setSeen(initialGroups);
    setGroups(initialGroups);
  }
  const [count, setCount] = React.useState(streak.current);
  const [best, setBest] = React.useState(streak.best);
  const [celebrate, setCelebrate] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const inflight = React.useRef(new Set<string>());
  const countRef = React.useRef(streak.current);
  React.useEffect(() => {
    countRef.current = count;
  }, [count]);

  async function toggle(todo: TodoRow) {
    if (inflight.current.has(todo.id)) return;
    const done = !todo.done_at;
    const original = todo.done_at;
    setError(null);
    inflight.current.add(todo.id);
    setGroups((g) => applyOptimisticDone(g, todo.id, done));
    let res: Response;
    try {
      res = await fetch(`/api/todos/${todo.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ done }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch {
      setGroups((g) => setDoneAt(g, todo.id, original));
      setError(`Could not update "${todo.title}". Try again.`);
      return;
    } finally {
      inflight.current.delete(todo.id);
    }
    // The PATCH committed; a bad or missing body must not undo the optimistic state.
    const data = (await res.json().catch(() => null)) as { streak?: { current: number; best: number } | null } | null;
    if (data?.streak) {
      const next = data.streak.current;
      if (didStreakIncrease(countRef.current, next)) setCelebrate((c) => c + 1);
      countRef.current = next;
      setCount(next);
      setBest(data.streak.best);
    }
    router.refresh();
  }

  const total = doneCount(groups) + remainingCount(groups);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <StreakWidget count={count} best={best} freezeUsed={streak.freezeUsed} goalStreaks={goalStreaks} celebrate={celebrate} />
      <QuickAdd
        onAdded={(t) => {
          setGroups((g) => addLoose(g, t));
          router.refresh();
        }}
      />
      {error ? (
        <p role="alert" className="text-md text-danger">
          {error}
        </p>
      ) : null}
      <p className="text-md text-muted" aria-live="polite" data-testid="todo-progress">
        {doneCount(groups)} of {total} done today
      </p>
      {groups.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <p className="text-lg font-semibold">Nothing to do today</p>
          <p className="text-muted">Add a to-do above or wait for the planner to schedule sessions.</p>
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.key} className="flex flex-col gap-2" aria-label={g.title}>
            <GroupHeader group={g} actions={g.kind === "session" ? renderSessionActions?.(g) : undefined} />
            <ul className="flex flex-col gap-2">
              {g.todos.map((t) => (
                <TodoItem key={t.id} todo={t} onToggle={toggle} />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
