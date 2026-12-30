"use client";

import * as React from "react";
import type { Task } from "@ops-hub/client";
import { useOpsCall } from "@/components/ops/use-ops-call";
import { formatIn } from "@/lib/ops/zone";
import type { ProposalView } from "@/lib/ops/proposals";
import type { WorkTaskGroup } from "@/lib/ops/tasks";
import { BODY, H1, H2 } from "./bits";
import { When, useZone } from "./display";
import { WmButton } from "./controls";

const APPLIED: Record<string, string> = {
  created: "Approved. The event is on the Planner calendar.",
  manual: "Approved. This one cannot be applied automatically: change the calendar by hand.",
  none: "Declined.",
  pending: "Approved, but the calendar write failed. It is retried every minute.",
};

const ROW = "grid gap-1.5 px-3 py-2.5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start md:gap-x-4";
const LIST = "divide-y divide-wm-border rounded-tile border border-wm-border";
const PANEL = "grid gap-3 border-b border-wm-border px-4 py-4 md:px-6";
const META = "text-[13px] text-wm-muted";
const ALERT = "text-[13px] text-wm-red";
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);

/** Personal-lane hub tasks with Done and Dismiss, and pending invite proposals with Approve and Reject. No polling: an action refreshes the page. */
export function TasksPane({ groups, tasksError, proposals, proposalsError }: {
  groups: WorkTaskGroup[]; tasksError?: string; proposals: ProposalView[]; proposalsError?: string;
}) {
  return (
    <div className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 className={H1}>Tasks</h1>
      </header>
      <TaskPanel groups={groups} error={tasksError} />
      <InvitePanel proposals={proposals} error={proposalsError} />
    </div>
  );
}

function TaskPanel({ groups, error }: { groups: WorkTaskGroup[]; error?: string }) {
  const { call, busy, error: actionError } = useOpsCall();
  const [gone, setGone] = React.useState<Set<string>>(new Set());
  const [pending, setPending] = React.useState<string | null>(null);
  const set = async (t: Task, status: "done" | "dropped") => {
    setPending(`${status}:${t.id}`);
    const ok = await call("PATCH", `/api/ops/tasks/${encodeURIComponent(t.id)}`, { status });
    setPending(null);
    if (ok) setGone((g) => new Set(g).add(t.id));
  };
  const shown = groups.map((g) => ({ ...g, tasks: g.tasks.filter((t) => !gone.has(t.id)) })).filter((g) => g.tasks.length);
  return (
    <section aria-labelledby="tasks-title" className={PANEL}>
      <h2 id="tasks-title" className={H2}>Tasks</h2>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {actionError ? <p role="alert" className={ALERT}>{actionError}</p> : null}
      {!error && !shown.length ? <p className="text-[13px] text-wm-subtle">No open tasks.</p> : null}
      {shown.map((g) => (
        <div key={g.title} className="grid gap-1">
          <h3 className="text-[13px] font-medium text-wm-muted">{g.title}</h3>
          <ul className={LIST}>
            {g.tasks.map((t) => (
              <li key={t.id} aria-label={t.title} className={ROW}>
                <div className="grid min-w-0 gap-1">
                  <span className={`break-words ${BODY} ${t.important ? "font-semibold" : ""}`}>
                    {t.url ? <a href={t.url} target="_blank" rel="noopener noreferrer" className="text-wm-blue underline underline-offset-2">{t.title}</a> : t.title}
                  </span>
                  {t.due_at ? <span className={META}>Due <When at={t.due_at} style="long" /></span> : null}
                  {text(t.meta?.error) ? <p className={`break-words ${META}`}>{text(t.meta.error)}</p> : null}
                  {text(t.meta?.next_step) ? <p className="text-[13px] text-wm-text">{text(t.meta.next_step)}</p> : null}
                </div>
                <div className="flex gap-2">
                  <WmButton disabled={busy} busy={pending === `done:${t.id}`} onClick={() => void set(t, "done")} aria-label={`Done: ${t.title}`}>Done</WmButton>
                  <WmButton disabled={busy} busy={pending === `dropped:${t.id}`} onClick={() => void set(t, "dropped")} aria-label={`Dismiss: ${t.title}`}>Dismiss</WmButton>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function InvitePanel({ proposals, error }: { proposals: ProposalView[]; error?: string }) {
  const zone = useZone();
  const { call, busy, error: actionError } = useOpsCall();
  const [gone, setGone] = React.useState<Set<string>>(new Set());
  const [said, setSaid] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<string | null>(null);
  const go = async (p: ProposalView, decision: "approve" | "reject") => {
    setSaid(null);
    setPending(`${decision}:${p.id}`);
    const r = (await call("POST", `/api/ops/proposals/${encodeURIComponent(p.id)}/decide`, { decision })) as { applied?: string } | null;
    setPending(null);
    if (!r) return;
    setGone((g) => new Set(g).add(p.id));
    setSaid(APPLIED[r.applied ?? ""] ?? "Done.");
  };
  const shown = proposals.filter((p) => !gone.has(p.id));
  return (
    <section aria-labelledby="invites-title" className={PANEL}>
      <h2 id="invites-title" className={H2}>Invites to approve</h2>
      {error ? <p role="alert" className={ALERT}>{error}</p> : null}
      {actionError ? <p role="alert" className={ALERT}>{actionError === "already_decided" ? "Already decided elsewhere." : actionError}</p> : null}
      {said ? <p role="status" className={META}>{said}</p> : null}
      {!error && !shown.length ? <p className="text-[13px] text-wm-subtle">Nothing waiting for approval.</p> : null}
      {shown.length ? (
        <ul className={LIST}>
          {shown.map((p) => (
            <li key={p.id} aria-label={p.title} className={ROW}>
              <div className="grid min-w-0 gap-1">
                <span className={`break-words ${BODY}`}>{p.title}</span>
                <span className={`break-words ${META}`}>
                  {[p.kind, p.start_at && formatIn(zone, p.start_at, "long"), p.location, p.mailbox, !p.applicable && "apply by hand"].filter(Boolean).join(" · ")}
                </span>
              </div>
              <div className="flex gap-2">
                <WmButton disabled={busy} busy={pending === `approve:${p.id}`} onClick={() => void go(p, "approve")} aria-label={`Approve: ${p.title}`}>Approve</WmButton>
                <WmButton disabled={busy} busy={pending === `reject:${p.id}`} onClick={() => void go(p, "reject")} aria-label={`Reject: ${p.title}`}>Reject</WmButton>
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
