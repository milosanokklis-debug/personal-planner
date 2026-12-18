"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import type { Today } from "@/lib/life/today";

import { EventChip } from "./event-chip";
import { TaskRow } from "./task-row";
import { useTasks } from "./use-tasks";

export type TodayState = "loading" | "empty" | "error" | "success";

export type TodayViewProps = { state: TodayState; tz: string; data?: Today; onRetry?: () => void };

const outline = "border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus";
const link = "text-sm text-lf-accent underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lf-focus";
const card = "flex min-w-0 flex-col gap-2 rounded-md border border-lf-border bg-lf-surface p-3";
const fmtDay = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

export function TodayView({ state, tz, data, onRetry }: TodayViewProps) {
  const router = useRouter();
  const { tasks, errors, complete } = useTasks(data?.tasks ?? []);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });

  return (
    <section aria-label="Today" data-state={state} className="flex min-w-0 flex-col gap-4 p-4 md:p-6">
      {data ? <h2 className="text-lg font-semibold text-lf-text">{fmtDay.format(new Date(`${data.today}T00:00:00.000Z`))}</h2> : null}
      {state === "loading" ? (
        <TodaySkeleton />
      ) : state === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-lf-danger bg-lf-surface p-4 text-sm text-lf-danger">
          <span>Couldn&apos;t load today.</span>
          <Button variant="outline" size="sm" className={outline} onClick={onRetry ?? (() => router.refresh())}>
            Retry
          </Button>
        </div>
      ) : state === "empty" ? (
        <div className="flex flex-col items-start gap-2 rounded-md border border-lf-border bg-lf-surface p-4">
          <p className="text-sm text-lf-subtle">Nothing on today</p>
          <Link href="/life/tasks" className={link}>Add a task</Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <section aria-label="Agenda" className={card}>
            <h3 className="text-md font-medium text-lf-text">Agenda</h3>
            {data?.agenda.length ? (
              <ul className="flex flex-col gap-2">
                {data.agenda.map((i) => (
                  <li key={`${i.kind}:${i.id}`}>
                    <EventChip title={i.title} time={i.allDay ? "All day" : time.format(new Date(i.start))} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-lf-subtle">No events today</p>
            )}
          </section>
          <section aria-label="Top tasks" className={card}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-md font-medium text-lf-text">Top tasks</h3>
              <Link href="/life/tasks" className={link}>All tasks</Link>
            </div>
            {tasks.length ? (
              <ul className="flex flex-col gap-1">
                {tasks.map((t) => (
                  <li key={t.id}>
                    <TaskRow title={t.title} done={t.done} error={errors[t.id]} onToggle={(done) => complete(t.id, done)} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-lf-subtle">No open tasks</p>
            )}
          </section>
        </div>
      )}
    </section>
  );
}

export function TodaySkeleton() {
  return (
    <div aria-busy="true" className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <span role="status" className="sr-only">Loading today</span>
      <div className={card}>
        {[0, 1, 2].map((i) => <EventChip key={i} loading />)}
      </div>
      <div className={card}>
        {[0, 1, 2].map((i) => <TaskRow key={i} loading />)}
      </div>
    </div>
  );
}
