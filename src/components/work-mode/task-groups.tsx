"use client";

import * as React from "react";
import { Star } from "lucide-react";
import { KIND_LABEL, TASK_KINDS, formatDue, safeHref } from "@/lib/ops/labels";
import type { TaskLite } from "@/lib/ops/work-mode-shape";
import { StatusPill } from "./frame";
import { matches, useWorkSearch } from "./search";

const due = (t: TaskLite) => (t.due_at ? Date.parse(t.due_at) : Number.POSITIVE_INFINITY);

/** Open hub tasks grouped by kind (fixed kind order), soonest due first, filtered by the header search. */
export function TaskGroups({ tasks, now }: { tasks: TaskLite[]; now: string }) {
  const q = useWorkSearch();
  const groups = React.useMemo(() => {
    const shown = tasks.filter((t) => matches(q, t.title, KIND_LABEL[t.kind]));
    return TASK_KINDS.map((kind) => ({ kind, list: shown.filter((t) => t.kind === kind).sort((a, b) => due(a) - due(b) || a.title.localeCompare(b.title)) })).filter((g) => g.list.length);
  }, [tasks, q]);
  if (!tasks.length) return <p className="py-6 text-center text-sm text-wm-subtle">No open personal tasks.</p>;
  if (!groups.length) return <p className="py-6 text-center text-sm text-wm-subtle">No task matches the search.</p>;
  const n = Date.parse(now);
  return (
    <div className="flex flex-col gap-4">
      {groups.map((g) => (
        <section key={g.kind} aria-label={KIND_LABEL[g.kind]}>
          <h3 className="mb-1 flex items-center gap-2 font-mono text-2xs uppercase tracking-[0.14em] text-wm-subtle">
            {KIND_LABEL[g.kind]}<span className="rounded-tile bg-wm-card-2 px-1.5 text-wm-muted">{g.list.length}</span>
          </h3>
          <ul className="flex flex-col divide-y divide-wm-border">
            {g.list.map((t) => {
              const href = safeHref(t.url);
              const overdue = t.due_at && Date.parse(t.due_at) < n;
              return (
                <li key={t.id} className="flex items-center gap-3 py-2 text-md">
                  {t.important ? <Star className="size-3.5 shrink-0 fill-wm-amber text-wm-amber" aria-label="Important" /> : <span className="w-3.5 shrink-0" />}
                  <span className="min-w-0 flex-1 truncate text-wm-text">
                    {href ? <a href={href} target="_blank" rel="noreferrer" className="hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{t.title}</a> : t.title}
                  </span>
                  {t.status === "in_progress" ? <StatusPill tone="blue">In progress</StatusPill> : null}
                  <span className={`w-40 shrink-0 text-right text-xs tabular-nums ${overdue ? "text-wm-red" : "text-wm-muted"}`}>{overdue ? "Overdue · " : ""}{formatDue(t.due_at)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
