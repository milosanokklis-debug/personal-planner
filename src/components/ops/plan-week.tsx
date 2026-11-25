"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { formatDue } from "@/lib/ops/labels";

type Block = { kind: "task" | "job" | "course"; ref_id: string; title: string; start: string; end: string };
type Goal = { course: string; targetMin: number; placedMin: number; met: boolean; reason?: string };
type Result = { dryRun: boolean; blocks: Block[]; unplaced: { ref_id: string; title: string; minutes: number }[]; goals?: Goal[]; created: number; deleted: number };

const ERR: Record<string, string> = {
  hub_unavailable: "Hub unavailable: nothing was changed.",
  hub_not_configured: "Hub not configured: nothing was changed.",
  hub_unauthorized: "The hub refused the planner's token: nothing was changed.",
  plan_running: "A plan is already running. Try again in a moment.",
};

export function PlanWeek({ futureBlocks }: { futureBlocks: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [res, setRes] = React.useState<Result | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const go = async (dryRun: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api/ops/plan", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dryRun }) });
      const b = (await r.json().catch(() => ({}))) as Result & { error?: string };
      if (!r.ok) {
        setError(ERR[b.error ?? ""] ?? b.error ?? `Plan failed (${r.status})`);
        return;
      }
      setRes(b);
      if (!dryRun) router.refresh();
    } catch {
      setError("Network error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="plan-heading" className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4">
      <h2 id="plan-heading" className="text-lg font-semibold">Plan my week</h2>
      <p className="text-muted">
        Places work blocks for open hub tasks (with a due date and an estimate), study blocks for your course-hours goals and
        active work-lane jobs on the Planner calendar, inside your working hours, outside sleep and before the latest block
        time, around busy time and protected times, up to the daily ceiling. Running it again replaces only
        its own future blocks. {futureBlocks} future block{futureBlocks === 1 ? "" : "s"} now.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button disabled={busy} onClick={() => void go(false)}>Plan my week</Button>
        <Button variant="outline" disabled={busy} onClick={() => void go(true)}>Preview (writes nothing)</Button>
      </div>
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      {res ? (
        <div role="status" className="flex flex-col gap-2 text-sm">
          <p>{res.dryRun ? `Preview: ${res.blocks.length} blocks.` : `Placed ${res.created} blocks, replaced ${res.deleted}.`}</p>
          <ul className="flex flex-col gap-1">
            {res.blocks.map((b) => (
              <li key={`${b.ref_id}-${b.start}`}>
                {formatDue(b.start)} to {new Date(b.end).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })}: {b.title}
                {b.kind === "job" ? " (job)" : ""}
              </li>
            ))}
          </ul>
          {res.goals?.length ? (
            <ul aria-label="Course goals" className="flex flex-col gap-1">
              {res.goals.map((g) => (
                <li key={g.course} className={g.met ? "" : "text-danger"}>
                  {g.met ? `${g.course}: ${g.targetMin / 60} h goal met (${Math.round(g.placedMin)} min planned).` : `Cannot be met. ${g.reason}`}
                </li>
              ))}
            </ul>
          ) : null}
          {res.unplaced.length ? (
            <p className="text-danger">Not placed: {res.unplaced.map((u) => `${u.title} (${u.minutes} min)`).join(", ")}</p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
