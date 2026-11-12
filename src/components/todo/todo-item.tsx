"use client";

import * as React from "react";
import { CheckIcon, ChevronDownIcon, ExternalLinkIcon } from "lucide-react";
import type { TodoRow } from "@/lib/todos";
import { cn } from "@/lib/utils";
import { isPriorityTodo, safeHttpUrl } from "./helpers";

const DUE_FMT = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const fmtDue = (v: string): string | null => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : DUE_FMT.format(d);
};
const dueLabel = (t: TodoRow): string | null => (t.due_at ? fmtDue(t.due_at) : t.due ? fmtDue(`${t.due}T12:00:00Z`) : null);

export function TodoItem({ todo, onToggle }: { todo: TodoRow; onToggle: (t: TodoRow) => void }) {
  const [open, setOpen] = React.useState(false);
  const panelId = React.useId();
  const done = !!todo.done_at;
  const priority = isPriorityTodo(todo);
  const href = safeHttpUrl(todo.link_url);
  const due = dueLabel(todo);
  const gmail = todo.source === "email" && href?.startsWith("https://mail.google.com/") ? href : null;
  const title = (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 text-left">
      <span className={cn("text-body break-words", done && "text-muted line-through")}>{todo.title}</span>
      {due ? <span className="text-xs text-muted">Due {due}</span> : null}
      {todo.carried_from ? (
        <span className="rounded-pill bg-accent-band px-2 py-0.5 text-xs text-foreground">Carried over</span>
      ) : null}
    </span>
  );
  return (
    <li
      className={cn("rounded-lg border border-border bg-surface", priority && "border-border-strong")}
      data-testid="todo-item"
    >
      <div className="flex items-center">
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={todo.title}
          onClick={() => onToggle(todo)}
          className="flex size-10 shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span
            className={cn(
              "flex size-5 items-center justify-center rounded-sm border",
              done ? "border-accent bg-accent text-primary-foreground" : "border-text-muted bg-canvas",
            )}
          >
            {done ? <CheckIcon className="size-3.5" aria-hidden="true" /> : null}
          </span>
        </button>
        {priority ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={[`${todo.title} details`, due ? `due ${due}` : null, todo.carried_from ? "carried over" : null].filter(Boolean).join(", ")}
            aria-controls={open ? panelId : undefined}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-10 min-w-0 flex-1 items-center gap-2 py-1.5 pr-3 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {title}
            {todo.priority && todo.priority >= 2 ? (
              <span className="shrink-0 rounded-pill bg-accent-band px-2 py-0.5 text-xs text-foreground">
                {todo.priority === 3 ? "Top" : "High"}
              </span>
            ) : null}
            <ChevronDownIcon className={cn("size-4 shrink-0 text-muted transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden="true" />
          </button>
        ) : (
          <div className="flex min-h-10 min-w-0 flex-1 items-center py-1.5 pr-3">{title}</div>
        )}
      </div>
      {gmail ? (
        <a
          href={gmail}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-1.5 pl-10 pr-3 text-md text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          Open in Gmail<span className="sr-only"> (opens in new tab)</span> <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
        </a>
      ) : null}
      {priority && open ? (
        <div id={panelId} className="flex flex-col gap-2 border-t border-border px-3 py-3 pl-10">
          {todo.explainer ? <p className="text-md break-words whitespace-pre-line text-muted">{todo.explainer}</p> : null}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-10 w-fit items-center gap-1.5 text-md text-accent underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              Open task<span className="sr-only"> (opens in new tab)</span> <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
            </a>
          ) : null}
          {!todo.explainer && !href ? <p className="text-md text-muted">No extra details.</p> : null}
        </div>
      ) : null}
    </li>
  );
}
