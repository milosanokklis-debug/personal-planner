"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { formatDue } from "@/lib/ops/labels";
import type { ProposalView } from "@/lib/ops/proposals";
import { useOpsCall } from "./use-ops-call";

const APPLIED: Record<string, string> = {
  created: "Approved. The event is on the Planner calendar.",
  manual: "Approved. This one cannot be applied automatically: change the calendar by hand.",
  none: "Declined.",
  pending: "Approved, but the calendar write failed. It is retried every minute.",
};

export function ApprovalsPanel({ proposals }: { proposals: ProposalView[] }) {
  const { call, busy, error } = useOpsCall();
  const [done, setDone] = React.useState<string | null>(null);
  const go = async (id: string, decision: "approve" | "reject") => {
    const r = (await call("POST", `/api/ops/proposals/${encodeURIComponent(id)}/decide`, { decision })) as { applied?: string } | null;
    if (r?.applied) setDone(APPLIED[r.applied] ?? "Done.");
  };
  return (
    <section aria-labelledby="appr-heading" className="flex flex-col gap-3">
      <h2 id="appr-heading" className="text-lg font-semibold">Pending calendar proposals</h2>
      {error ? <p role="alert" className="text-sm text-danger">{error === "already_decided" ? "Already decided elsewhere." : error}</p> : null}
      {done ? <p role="status" className="text-sm">{done}</p> : null}
      {proposals.length === 0 ? <p className="text-muted">Nothing waiting for approval.</p> : null}
      <ul className="flex flex-col gap-2">
        {proposals.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-3">
            <div className="flex flex-col">
              <span className="font-medium">{p.title}</span>
              <span className="text-sm text-muted">
                {p.kind}{p.start_at ? ` · ${formatDue(p.start_at)}` : ""}{p.location ? ` · ${p.location}` : ""}{p.applicable ? "" : " · apply by hand"}
              </span>
            </div>
            <div className="flex gap-2">
              <Button disabled={busy} onClick={() => void go(p.id, "approve")}>Approve</Button>
              <Button variant="outline" disabled={busy} onClick={() => void go(p.id, "reject")}>Decline</Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
