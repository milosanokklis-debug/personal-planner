"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { addDays } from "@/lib/life/calendar";
import { taskRank, type Task } from "@/lib/life/tasks";
import { cn } from "@/lib/utils";

import { DatePicker } from "./date-picker";
import { QuickAdd } from "./quick-add";
import { TaskRow } from "./task-row";
import { useTasks } from "./use-tasks";

export type TasksState = "loading" | "empty" | "error" | "success";

export type TasksViewProps = { state: TasksState; today: string; tasks?: Task[]; onRetry?: () => void };

const outline = "border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus";
const fmtShort = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function dueLabel(t: Task, today: string): string {
  if (!t.due) return "";
  if (t.due === today) return "Today";
  if (t.due === addDays(today, 1)) return "Tomorrow";
  const day = fmtShort.format(new Date(`${t.due}T00:00:00.000Z`));
  return taskRank(t, today) === 0 ? `Overdue · ${day}` : day;
}

export function TasksView({ state, today, tasks: initial = [], onRetry }: TasksViewProps) {
  const router = useRouter();
  const { tasks, errors, add, complete, reschedule } = useTasks(initial);
  const [picking, setPicking] = useState<string | null>(null);
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);

  function row(t: Task) {
    const saving = t.id.startsWith("pending:");
    const label = dueLabel(t, today);
    return (
      <li key={t.id} className="flex flex-col gap-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <TaskRow title={t.title} done={t.done} disabled={saving} error={errors[t.id]} onToggle={(d) => complete(t.id, d)} />
          </div>
          {label ? (
            <span className={cn("shrink-0 py-2 text-sm", taskRank(t, today) === 0 ? "text-lf-danger" : "text-lf-muted")}>{label}</span>
          ) : null}
          {saving || t.done ? null : (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Reschedule ${t.title}`}
              aria-expanded={picking === t.id}
              aria-controls={`pick-${t.id}`}
              className={cn(outline, "mt-1 shrink-0")}
              onClick={() => setPicking(picking === t.id ? null : t.id)}
            >
              Date
            </Button>
          )}
        </div>
        {picking === t.id ? (
          <div id={`pick-${t.id}`} className="flex flex-col items-start gap-2 pl-3" onKeyDown={(e) => e.key === "Escape" && setPicking(null)}>
            <DatePicker
              value={t.due ?? undefined}
              month={(t.due ?? today).slice(0, 7)}
              onChange={(iso) => {
                setPicking(null);
                reschedule(t.id, iso);
              }}
            />
            {t.due ? (
              <Button
                variant="outline"
                size="sm"
                className={outline}
                onClick={() => {
                  setPicking(null);
                  reschedule(t.id, null);
                }}
              >
                Clear date
              </Button>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  }

  return (
    <section aria-label="Tasks" data-state={state} className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-4 p-4 md:p-6">
      {state === "loading" ? (
        <TasksSkeleton />
      ) : state === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-lf-danger bg-lf-surface p-4 text-sm text-lf-danger">
          <span>Couldn&apos;t load your tasks.</span>
          <Button variant="outline" size="sm" className={outline} onClick={onRetry ?? (() => router.refresh())}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <QuickAdd placeholder="Add a task" error={errors.add} onSubmit={add} />
          {open.length ? (
            <ul aria-label="Open tasks" className="flex flex-col gap-1 rounded-md border border-lf-border bg-lf-surface p-2">
              {open.map(row)}
            </ul>
          ) : (
            <p className="rounded-md border border-lf-border bg-lf-surface p-4 text-sm text-lf-subtle">
              {done.length ? "All done" : "No tasks yet"}
            </p>
          )}
          {done.length ? (
            <details className="rounded-md border border-lf-border bg-lf-surface p-2">
              <summary className="cursor-pointer rounded-md px-3 py-2 text-sm text-lf-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lf-focus">
                Done ({done.length})
              </summary>
              <ul aria-label="Done tasks" className="flex flex-col gap-1">
                {done.map(row)}
              </ul>
            </details>
          ) : null}
        </>
      )}
    </section>
  );
}

export function TasksSkeleton() {
  return (
    <div aria-busy="true" className="flex flex-col gap-1 rounded-md border border-lf-border bg-lf-surface p-2">
      <span role="status" className="sr-only">Loading tasks</span>
      {[0, 1, 2, 3].map((i) => <TaskRow key={i} loading />)}
    </div>
  );
}
