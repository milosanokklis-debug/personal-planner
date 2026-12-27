"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { BranchRepair } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { H2, LABEL, MONO, getJson, postJson } from "./bits";
import { WmButton } from "./controls";

/** Read only while a repair runs and the tab is visible (hub v3.110 budget). */
const POLL_MS = 3_000;

const short = (sha: string) => sha.slice(0, 12);
const routeOf = (id: string) => `/api/ops/branch-repairs/${encodeURIComponent(id)}`;

function refusal(r: { error: string; status?: number; code?: string }): string {
  if (r.code === "busy") return "The device is running another command. Try again in a few minutes.";
  if (r.code === "bad_state") return "This request changed since the page was loaded. Reload the page.";
  if (r.code === "job_done") return "The job is done, so its branch stays as it is.";
  if (r.status === 404) return "Not available yet: the hub is older than this page.";
  return r.error;
}

/** A job's requests to move its own branch back (hub v3.110): the owner decides each one here. */
export function BranchRepairs({ repairs, isOwner }: { repairs: BranchRepair[]; isOwner: boolean }) {
  if (!repairs.length) return null;
  return (
    <section id="branch-repair" aria-labelledby="branch-repair-title" className="grid min-w-0 scroll-mt-14 gap-2">
      <h2 id="branch-repair-title" className={`text-wm-text ${H2}`}>Branch repair</h2>
      <ul className="grid gap-3">
        {repairs.map((r) => <Repair key={r.id} initial={r} isOwner={isOwner} />)}
      </ul>
    </section>
  );
}

function Repair({ initial, isOwner }: { initial: BranchRepair; isOwner: boolean }) {
  const router = useRouter();
  const [read, setRead] = React.useState(initial);
  const [pending, setPending] = React.useState<"move" | "decline" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const r = read.updated_at >= initial.updated_at ? read : initial;

  const show = (next: BranchRepair) => {
    setRead(next);
    // The hub cleared the job's flag and wrote its log: show them.
    if (["done", "outdated", "declined"].includes(next.state)) router.refresh();
  };
  const decide = async (what: "move" | "decline") => {
    setPending(what);
    setError(null);
    const a = await postJson<BranchRepair>(routeOf(r.id), what === "move" ? { tip: r.tip, target: r.target } : { decline: true });
    setPending(null);
    if (a.ok) show(a.value);
    else setError(refusal(a));
  };

  const undecided = r.state === "open" || r.state === "failed";
  return (
    <li className="grid min-w-0 gap-3 rounded-tile border border-wm-border bg-wm-panel p-4">
      <p className="break-words">
        <span translate="no" className={`text-sm text-wm-muted ${MONO}`}>{r.repo}</span>
        <span className="block">{r.why}</span>
      </p>
      {undecided || r.state === "running" ? <Plan r={r} /> : null}
      <Outcome r={r} />
      {r.state === "running" ? <Follow id={r.id} onRead={show} /> : null}
      {error ? <p role="alert" className="break-words text-[13px] text-wm-red">{error}</p> : null}
      {undecided && isOwner ? (
        <div className="flex flex-wrap gap-2">
          <WmButton variant="primary" disabled={pending !== null} busy={pending === "move"} onClick={() => void decide("move")}>{r.state === "failed" ? "Try again" : "Move the branch back"}</WmButton>
          <WmButton variant="ghost" disabled={pending !== null} busy={pending === "decline"} onClick={() => void decide("decline")}>Don&apos;t do it</WmButton>
        </div>
      ) : undecided ? <p className="text-[13px] text-wm-muted">Only the owner can decide this.</p> : null}
    </li>
  );
}

function Plan({ r }: { r: BranchRepair }) {
  const facts = [["Branch", r.branch], ["Now at", short(r.tip)], ["Goes back to", short(r.target)]];
  return (
    <>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
        {facts.map(([label, value]) => (
          <React.Fragment key={label}>
            <dt className={LABEL}>{label}</dt>
            <dd translate="no" className={`text-sm leading-4 break-all ${MONO}`}>{value}</dd>
          </React.Fragment>
        ))}
      </dl>
      <div className="grid gap-1">
        <p className={LABEL}>Commits that go ({r.commits.length})</p>
        <ul aria-label="Commits that go" className="grid max-h-64 gap-1 overflow-y-auto">
          {r.commits.map((c) => (
            <li key={c.sha} className="break-words"><span translate="no" className={`text-sm text-wm-muted ${MONO}`}>{short(c.sha)}</span> {c.subject}</li>
          ))}
        </ul>
      </div>
      <p className="text-[13px] text-wm-muted">
        This does not erase the commits: GitHub keeps them for anyone with the link, so a leaked secret must still be replaced.
        If the branch goes back to where it began, GitHub closes its pull request.
      </p>
    </>
  );
}

function Outcome({ r }: { r: BranchRepair }) {
  if (r.state === "open") return null;
  if (r.state === "failed") return <p role="alert" className="break-words text-wm-red">It did not work: {r.note}</p>;
  const text = {
    running: "Moving the branch back. This can take a minute.",
    done: `Done: ${r.note}`,
    outdated: `Nothing was moved: ${r.note}. The job looks at the branch again.`,
    declined: "You said no. The job goes on without it.",
  }[r.state];
  return <p role="status" className={`break-words ${r.state === "done" ? "text-wm-green" : "text-wm-muted"}`}>{text}</p>;
}

function Follow({ id, onRead }: { id: string; onRead: (r: BranchRepair) => void }) {
  useVisiblePoll(async () => {
    const a = await getJson<BranchRepair>(routeOf(id));
    if (a.ok) onRead(a.value);
    return a.ok;
  }, POLL_MS);
  return null;
}
