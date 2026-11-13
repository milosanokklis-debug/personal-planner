"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { didStreakIncrease } from "@/components/streak/helpers";
import { StreakWidget, type GoalStreak } from "@/components/streak/streak-widget";
import type { TodoRow } from "@/lib/todos";
import { GroupHeader } from "./group-header";
import { dueGroupFor } from "@/lib/todos/due-group";
import { applyOptimisticDone, doneCount, orderGroups, remainingCount, type TodoGroup } from "./helpers";
import { Button } from "@/components/ui/button";
import { PlannerRunButton } from "./planner-run-button";
import { QuickAdd } from "./quick-add";
import { TodoItem } from "./todo-item";

export type StreakInfo = { current: number; best: number; freezeUsed: boolean };

function setDoneAt(groups: TodoGroup[], id: string, doneAt: string | null): TodoGroup[] {
  return groups.map((g) => ({ ...g, todos: g.todos.map((t) => (t.id === id ? { ...t, done_at: doneAt } : t)) }));
}

function addLoose(groups: TodoGroup[], todo: TodoRow): TodoGroup[] {
  if (groups.some((g) => g.todos.some((t) => t.id === todo.id))) return groups;
  const lg = dueGroupFor(todo);
  if (groups.some((g) => g.key === lg.key)) return groups.map((g) => (g.key === lg.key ? { ...g, todos: [...g.todos, todo] } : g));
  return orderGroups([...groups, { ...lg, timeRange: null, todos: [todo] }]);
}

function addToSession(groups: TodoGroup[], key: string, todo: TodoRow): TodoGroup[] {
  return groups.map((g) => (g.key === key ? { ...g, todos: [...g.todos, todo] } : g));
}

function SessionAdd({ sessionId, onAdded }: { sessionId: string; onAdded: (t: TodoRow) => void }) {
  const [open, setOpen] = React.useState(false);
  if (open) return <QuickAdd sessionId={sessionId} autoFocus onAdded={onAdded} />;
  return (
    <div>
      <Button variant="outline" onClick={() => setOpen(true)}>
        Add a to-do
      </Button>
    </div>
  );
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
  const addRef = React.useRef<HTMLInputElement>(null);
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
    <div className="flex w-full flex-col gap-5">
      <StreakWidget count={count} best={best} freezeUsed={streak.freezeUsed} goalStreaks={goalStreaks} celebrate={celebrate} />
      <QuickAdd
        inputRef={addRef}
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
          <p className="text-muted">Add a to-do or run the planner to schedule sessions.</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            <PlannerRunButton />
            <Button variant="outline" onClick={() => addRef.current?.focus()}>
              Add a to-do
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-2 2xl:grid-cols-3" data-testid="todo-groups">
        {groups.map((g) => (
          <section key={g.key} className="flex flex-col gap-3" aria-label={g.title}>
            <GroupHeader group={g} actions={g.kind === "session" ? renderSessionActions?.(g) : undefined} />
            <ul className="flex flex-col gap-3" data-testid="todo-items">
              {g.todos.map((t) => (
                <TodoItem key={t.id} todo={t} onToggle={toggle} />
              ))}
            </ul>
            {g.kind === "session" && g.todos.length === 0 ? (
              <SessionAdd
                sessionId={g.key}
                onAdded={(t) => {
                  setGroups((cur) => addToSession(cur, g.key, t));
                  router.refresh();
                }}
              />
            ) : null}
          </section>
        ))}
        </div>
      )}
    </div>
  );
}
