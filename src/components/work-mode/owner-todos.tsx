"use client";

import * as React from "react";
import Link from "next/link";
import type { TodoClosed, TodoView } from "@/lib/ops/checks";
import { H2, LABEL, LinkedText, MONO, postJson, shortDateTime, type Answer } from "./bits";
import { WmButton } from "./controls";
import { LINK } from "./job-check";
import { jobHref } from "./shell";

type Close = "done" | "dismiss";

const SAVED: Record<Close, string> = {
  done: "is done. The Taskmaster tests the job again.",
  dismiss: "is dismissed. The job's result is now “cannot verify”.",
};

export const closeTodo = (id: string, how: Close) => postJson<TodoClosed>(`/api/ops/owner-todos/${encodeURIComponent(id)}/${how}`);

/** The steps only the owner can do. `onClose` saves one and keeps the list; a closing item leaves the open list at once. */
export function OwnerTodos({ todos, onClose }: { todos: TodoView[]; onClose: (id: string, how: Close) => Promise<Answer<TodoClosed>> }) {
  const [closing, setClosing] = React.useState<string[]>([]);
  const [note, setNote] = React.useState<{ text: string; failed?: boolean } | null>(null);
  const noteRef = React.useRef<HTMLParagraphElement>(null);
  const open = todos.filter((t) => t.state === "open" && !closing.includes(t.id));
  const closed = todos.filter((t) => t.state !== "open");

  const close = async (t: TodoView, how: Close) => {
    if (how === "dismiss" && !window.confirm(`Dismiss “${t.title}”? The job's result becomes “cannot verify”.`)) return;
    setClosing((ids) => [...ids, t.id]);
    setNote({ text: `Saving “${t.title}”…` });
    // The pressed button goes away with its item: keyboard focus moves to the outcome.
    noteRef.current?.focus();
    const r = await onClose(t.id, how);
    setClosing((ids) => ids.filter((id) => id !== t.id));
    setNote(r.ok ? { text: `“${t.title}” ${SAVED[how]}` } : { text: `“${t.title}” was not saved. ${r.error}`, failed: true });
  };

  return (
    <section aria-label="Owner to-do" className="grid min-w-0 gap-2">
      <h2 className={H2}>Owner to-do <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{open.length}</span></h2>
      <p ref={noteRef} tabIndex={-1} role={note?.failed ? "alert" : "status"} className={`break-words empty:sr-only focus-visible:outline-2 focus-visible:outline-wm-blue ${note?.failed ? "text-wm-red" : "text-wm-muted"}`}>{note?.text}</p>
      {open.length === 0 ? <p className="text-wm-subtle">Nothing for you to do.</p> : (
        <ul aria-label="Open steps" className="grid gap-3">
          {open.map((t) => (
            <li key={t.id} id={`todo-${t.id}`} className="grid min-w-0 scroll-mt-16 gap-2 rounded-tile border border-wm-border bg-wm-card p-4 target:border-wm-blue">
              <h3 className="font-medium break-words">{t.title}</h3>
              <div className="grid gap-0.5"><span className={LABEL}>Does not work until then</span><p className="break-words">{t.blocks}</p></div>
              <div className="grid gap-0.5"><span className={LABEL}>Steps</span><p className="break-words whitespace-pre-wrap"><LinkedText text={t.steps} /></p></div>
              <div className="grid gap-0.5"><span className={LABEL}>From the job</span><p><Link href={jobHref(t.jobId)} className={LINK}>{t.jobTitle}</Link></p></div>
              <div className="flex flex-wrap gap-2">
                <WmButton variant="primary" aria-label={`Done: ${t.title}`} onClick={() => void close(t, "done")}>Done</WmButton>
                <WmButton aria-label={`Dismiss: ${t.title}`} onClick={() => void close(t, "dismiss")}>Dismiss</WmButton>
              </div>
            </li>
          ))}
        </ul>
      )}
      {closed.length ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-[13px] leading-5 text-wm-muted focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">Closed ({closed.length})</summary>
          <ul aria-label="Closed steps" className="divide-y divide-wm-border">
            {closed.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 break-words">{t.title}</span>
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{t.state}{t.closedAt ? <> · <time dateTime={t.closedAt}>{shortDateTime(t.closedAt)}</time></> : null}</span>
                {t.state === "dismissed" ? <WmButton disabled={closing.includes(t.id)} aria-label={`Done: ${t.title}`} onClick={() => void close(t, "done")}>Done</WmButton> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
