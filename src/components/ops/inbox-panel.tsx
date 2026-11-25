"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDue } from "@/lib/ops/labels";
import { inboxActionPath, type InboxNote } from "@/lib/ops/inbox-shape";
import { useOpsCall } from "./use-ops-call";

const KIND: Record<string, string> = {
  summary: "Morning summary", progress: "Progress check", checkin: "Evening check-in", warning: "Warning",
  proposal: "Calendar proposal", offline: "PC offline", dead: "Job failed",
};

function ProgressRow({ item, call, busy }: { item: { task_id: string; title: string }; call: ReturnType<typeof useOpsCall>["call"]; busy: boolean }) {
  const [left, setLeft] = React.useState("");
  const [said, setSaid] = React.useState<string | null>(null);
  const answer = async (answer: string, label: string) => {
    const minutes = answer === "partly" && left.trim() !== "" ? Number(left) : undefined;
    const r = await call("POST", "/api/ops/inbox/progress", { task_id: item.task_id, answer, ...(minutes !== undefined ? { minutes_left: minutes } : {}) });
    if (r) setSaid(label);
  };
  return (
    <li className="flex flex-wrap items-center gap-2">
      <span className="min-w-40 font-medium">{item.title}</span>
      {said ? <span role="status" className="text-sm text-muted">Answered: {said}</span> : (
        <>
          <Button size="sm" disabled={busy} onClick={() => void answer("done", "Done")}>Done</Button>
          <Input aria-label={`Minutes left for ${item.title}`} type="number" min={0} max={10000} className="w-28" placeholder="min left" value={left} onChange={(e) => setLeft(e.target.value)} />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer("partly", "Partly")}>Partly</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void answer("not_started", "Not started")}>Not started</Button>
        </>
      )}
    </li>
  );
}

export function InboxPanel({ notes }: { notes: InboxNote[] }) {
  const { call, busy, error } = useOpsCall();
  const [decided, setDecided] = React.useState<Record<string, string>>({});
  const decide = async (id: string, decision: "approve" | "reject") => {
    const r = (await call("POST", inboxActionPath(id), { decision })) as { applied?: string } | null;
    if (r) setDecided((d) => ({ ...d, [id]: decision === "approve" ? "Approved" : "Rejected" }));
  };
  return (
    <section aria-label="Inbox" className="flex flex-col gap-3">
      {error ? <p role="alert" className="text-sm text-danger">{error === "task_closed" ? "That task is already closed." : error === "already_decided" ? "Already decided." : error}</p> : null}
      {notes.length === 0 ? <p className="text-muted">Nothing from the hub in the last 7 days.</p> : null}
      <ul className="flex flex-col gap-3">
        {notes.map((n) => (
          <li key={n.id} className="flex flex-col gap-2 rounded-xl border border-border bg-surface p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold">{n.title}</span>
              <span className="text-sm text-muted">{KIND[n.kind] ?? n.kind} · {formatDue(n.created_at)}</span>
            </div>
            {n.body ? <p className="whitespace-pre-line text-sm">{n.body}</p> : null}
            {n.items.length && (n.kind === "progress" || n.kind === "checkin") ? (
              <ul className="flex flex-col gap-2">{n.items.map((i) => <ProgressRow key={i.task_id} item={i} call={call} busy={busy} />)}</ul>
            ) : null}
            {n.proposal_id ? (
              decided[n.proposal_id] ? <p role="status" className="text-sm text-muted">{decided[n.proposal_id]}</p> : (
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy} onClick={() => void decide(n.proposal_id!, "approve")}>Approve</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void decide(n.proposal_id!, "reject")}>Reject</Button>
                </div>
              )
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
