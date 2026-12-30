"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import type { BranchRepair, ConsoleApproval, RefDeletion } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { H2, LABEL, MONO, getJson, postJson } from "./bits";
import { When, useTimes } from "./display";
import { WmButton } from "./controls";

type Request = BranchRepair | RefDeletion;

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

/** A job's requests to move its own branch back (hub v3.110) or to delete one ref (v3.111): the owner decides each one here. */
export function BranchRepairs({ repairs, isOwner }: { repairs: Request[]; isOwner: boolean }) {
  const moves = repairs.filter((r) => r.kind !== "delete");
  const deletions = repairs.filter((r) => r.kind === "delete");
  return (
    <>
      {moves.length ? <Cards id="branch-repair" title="Branch repair">{moves.map((r) => <Repair key={r.id} initial={r} isOwner={isOwner} />)}</Cards> : null}
      {deletions.length ? <Cards id="ref-deletion" title="Delete from GitHub">{deletions.map((r) => <Deletion key={r.id} initial={r} isOwner={isOwner} />)}</Cards> : null}
    </>
  );
}

function Cards({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="grid min-w-0 scroll-mt-14 gap-2">
      <h2 id={`${id}-title`} className={`text-wm-text ${H2}`}>{title}</h2>
      <ul className="grid gap-3">{children}</ul>
    </section>
  );
}

/** One request as last read, and the owner's one answer to it; `ended` states cleared the job's flag. */
function useDecision<R extends Request>(initial: R, ended: R["state"][]) {
  const router = useRouter();
  const [read, setRead] = React.useState(initial);
  const [pending, setPending] = React.useState<"approve" | "decline" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const r = read.updated_at >= initial.updated_at ? read : initial;

  const show = (next: R) => {
    setRead(next);
    // The hub cleared the job's flag and wrote its log: show them.
    if (ended.includes(next.state)) router.refresh();
  };
  const decide = async (what: "approve" | "decline", body: object) => {
    setPending(what);
    setError(null);
    const a = await postJson<R>(routeOf(r.id), body);
    setPending(null);
    if (a.ok) show(a.value);
    else setError(refusal(a));
  };
  return { r, pending, error, show, approve: (body: object) => void decide("approve", body), decline: () => void decide("decline", { decline: true }) };
}

function Repair({ initial, isOwner }: { initial: BranchRepair; isOwner: boolean }) {
  const { r, pending, error, show, approve, decline } = useDecision(initial, ["done", "outdated", "declined"]);
  const undecided = r.state === "open" || r.state === "failed";
  return (
    <li className="grid min-w-0 gap-3 rounded-tile border border-wm-border bg-wm-panel p-4">
      <Why r={r} />
      {undecided || r.state === "running" ? <Plan r={r} /> : null}
      <Outcome r={r} />
      {r.state === "running" ? <Follow<BranchRepair> id={r.id} onRead={show} /> : null}
      <Refused error={error} />
      {undecided && isOwner ? (
        <div className="flex flex-wrap gap-2">
          <WmButton variant="primary" disabled={pending !== null} busy={pending === "approve"} onClick={() => approve({ tip: r.tip, target: r.target })}>{r.state === "failed" ? "Try again" : "Move the branch back"}</WmButton>
          <WmButton variant="ghost" disabled={pending !== null} busy={pending === "decline"} onClick={decline}>Don&apos;t do it</WmButton>
        </div>
      ) : undecided ? <p className="text-[13px] text-wm-muted">Only the owner can decide this.</p> : null}
    </li>
  );
}

function Why({ r }: { r: Request }) {
  return (
    <p className="break-words">
      <span translate="no" className={`text-sm text-wm-muted ${MONO}`}>{r.repo}</span>
      <span className="block">{r.why}</span>
    </p>
  );
}

function Refused({ error }: { error: string | null }) {
  return error ? <p role="alert" className="break-words text-[13px] text-wm-red">{error}</p> : null;
}

function Facts({ facts }: { facts: string[][] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      {facts.map(([label, value]) => (
        <React.Fragment key={label}>
          <dt className={LABEL}>{label}</dt>
          <dd translate="no" className={`text-sm leading-4 [overflow-wrap:anywhere] ${MONO}`}>{value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

function Plan({ r }: { r: BranchRepair }) {
  const facts = [["Branch", r.branch], ["Now at", short(r.tip)], ["Goes back to", short(r.target)]];
  return (
    <>
      <Facts facts={facts} />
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

const isTag = (r: RefDeletion) => r.ref.startsWith("refs/tags/");
const nameOf = (r: RefDeletion) => r.ref.replace(/^refs\/(heads|tags)\//, "");

/** One branch or backup tag to delete: approved once, for exactly the shown ref and commit. */
function Deletion({ initial, isOwner }: { initial: RefDeletion; isOwner: boolean }) {
  const { r, pending, error, show, approve, decline } = useDecision(initial, ["done", "failed", "outdated", "declined"]);
  return (
    <li className="grid min-w-0 gap-3 rounded-tile border border-wm-border bg-wm-panel p-4">
      <Why r={r} />
      <Target r={r} />
      <p className="text-[13px]">GitHub may still show this commit to anyone who has its exact link. If it holds a password or key, replace that too.</p>
      {r.approval ? <ConsoleApproved approval={r.approval} /> : null}
      <DeletionOutcome r={r} />
      {r.state === "running" ? <Follow<RefDeletion> id={r.id} onRead={show} /> : null}
      <Refused error={error} />
      {r.state !== "open" && !r.lost ? null : !isOwner ? <p className="text-[13px] text-wm-muted">Only the owner can decide this.</p> : (
        <div className="flex flex-wrap gap-2">
          {r.state === "open" ? (
            <WmButton variant="danger" className="h-auto max-w-full whitespace-normal py-1.5 text-left [overflow-wrap:anywhere]" disabled={pending !== null} busy={pending === "approve"}
              onClick={() => approve({ ref: r.ref, tip: r.tip, commit: r.commit })}>{`Delete ${isTag(r) ? "tag" : "branch"} ${nameOf(r)}`}</WmButton>
          ) : null}
          <WmButton variant="ghost" disabled={pending !== null} busy={pending === "decline"} onClick={decline}>{r.lost ? "Go on without it" : "Don't do it"}</WmButton>
        </div>
      )}
    </li>
  );
}

function Target({ r }: { r: RefDeletion }) {
  const { fullDateTime } = useTimes();
  const more = r.others_total - r.others.length;
  return (
    <>
      <Facts facts={[
        [isTag(r) ? "Backup tag" : "Branch", nameOf(r)],
        ["Commit", r.commit],
        ...(r.tip === r.commit ? [] : [["Tag object", r.tip]]),
        ["Commit date", fullDateTime(r.commit_date)],
        ["Commits", `${r.commit_count} not in the default branch`],
        ["Backup goes to", r.device_name],
      ]} />
      {r.others_total ? (
        <div className="grid gap-1">
          <p className={LABEL}>Other refs with this commit ({r.others_total})</p>
          <ul aria-label="Other refs with this commit" translate="no" className={`grid max-h-64 gap-1 overflow-y-auto text-sm break-all ${MONO}`}>
            {r.others.map((o) => <li key={o}>{o}</li>)}
          </ul>
          {more > 0 ? <p className="text-[13px] text-wm-muted">and {more} more</p> : null}
          <p className="text-[13px] text-wm-muted">They stay, and GitHub never deletes refs/pull/*.</p>
        </div>
      ) : <p className="text-[13px] text-wm-muted">No other branch, tag or pull request holds this commit.</p>}
      {r.pull ? (
        <p className="text-[13px]">
          Deleting this branch closes its open pull request{" "}
          <a href={r.pull} target="_blank" rel="noreferrer" className="underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wm-blue">{`${r.repo}#${r.pull.split("/").pop()}`}</a>.
        </p>
      ) : null}
    </>
  );
}

/** The owner approved this in his lane console instead of here (hub v3.112). */
function ConsoleApproved({ approval }: { approval: ConsoleApproval }) {
  const { fullDateTime } = useTimes();
  return (
    <div className="grid min-w-0 gap-1 text-[13px]">
      <p className="text-wm-muted">Approved through the lane console on {fullDateTime(approval.at)}:</p>
      <blockquote className="[overflow-wrap:anywhere]">{`“${approval.words}”`}</blockquote>
    </div>
  );
}

function DeletionOutcome({ r }: { r: RefDeletion }) {
  if (r.state === "open") return null;
  if (r.lost) return <p role="alert" className="break-words text-wm-red">No answer: {r.note}. The deletion may have happened: check GitHub before you let the job go on.</p>;
  if (r.state === "failed") return <p role="alert" className="break-words text-wm-red">It did not work: {r.note}. The job asks you again if it is still needed.</p>;
  if (r.state === "done") {
    return (
      <div role="status" className="grid gap-1 break-words">
        <p className="text-wm-green">Deleted {nameOf(r)} on <When at={r.deleted_at ?? r.updated_at} style="full" />.</p>
        <p className="text-[13px]">Backup on {r.device_name}: <span translate="no" className={`break-all ${MONO}`}>{r.backup_path}</span></p>
      </div>
    );
  }
  const text = {
    running: "Making the backup, then deleting. This can take a few minutes.",
    outdated: `Nothing was deleted: ${r.note}. The job asks you again if it is still needed.`,
    declined: "You said no. The job goes on without it.",
  }[r.state];
  return <p role="status" className="break-words text-wm-muted">{text}</p>;
}

function Follow<R extends Request>({ id, onRead }: { id: string; onRead: (r: R) => void }) {
  useVisiblePoll(async () => {
    const a = await getJson<R>(routeOf(id));
    if (a.ok) onRead(a.value);
    return a.ok;
  }, POLL_MS);
  return null;
}
