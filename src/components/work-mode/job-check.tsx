"use client";

import * as React from "react";
import Link from "next/link";
import type { CheckItem } from "@ops-hub/client";
import type { CheckView, GroupKey, JobCheckView } from "@/lib/ops/checks";
import type { JobState } from "@/lib/ops/job-state";
import type { Lane } from "@/lib/ops/lane";
import { ClaimProof } from "@/components/ops/job-proofs";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { H2, LABEL, MONO, getJson } from "./bits";
import { When } from "./display";
import { HubFailure } from "./controls";
import { JobEta } from "./eta";
import { jobHref } from "./shell";

const CHECK_POLL_MS = 120_000;

/** Each status in words; "It" is the Taskmaster. */
const STATUS_TEXT: Record<GroupKey, string> = {
  waiting: "Its next test of this job is waiting.",
  checking: "It is testing this job now.",
  confirmed: "Everything it tested works.",
  problems: "It found problems.",
  waits_owner: "It waits for a step only you can do.",
  cannot_verify: "It could not test this job.",
};

const todoHref = (lane: Lane, id: string) => `/ops/work-mode/checks?lane=${lane}#todo-${encodeURIComponent(id)}`;

export const LINK = "break-words text-wm-blue underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wm-blue";

type Loaded = { /** null until the first answer. */ view: JobCheckView | null; error: string | null; retry: () => void };

/** A done job's checks, read at load and every 120 s while the tab shows; null for any other job and with an older hub. */
export function useJobCheck({ id, state }: { id: string; state: JobState }): Loaded | null {
  const [view, setView] = React.useState<JobCheckView | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [oldHub, setOldHub] = React.useState(false);
  const finish = state === "done" ? id : null;
  // A mark belongs to one finish: drop it when the job reopens or another job shows.
  const [prev, setPrev] = React.useState(finish);
  if (finish !== prev) {
    setPrev(finish);
    setView(null);
    setError(null);
  }
  const shown = React.useRef(finish);
  React.useEffect(() => { shown.current = finish; }, [finish]);

  const read = React.useCallback(() => finish === null ? Promise.resolve(true) :
    getJson<JobCheckView>(`/api/ops/console/jobs/${encodeURIComponent(finish)}/check`).then((r) => {
      if (shown.current !== finish) return true;
      setOldHub(!r.ok && r.status === 404);
      if (r.ok) setView(r.value);
      setError(r.ok ? null : r.error);
      return r.ok;
    }), [finish]);
  React.useEffect(() => { if (!document.hidden) void read(); }, [read]);
  useVisiblePoll(read, CHECK_POLL_MS);
  return finish && !oldHub ? { view, error, retry: () => void read() } : null;
}

/** What one check tested: each item with its proof, then the versions. */
export function CheckEvidence({ check: c }: { check: CheckView }) {
  return (
    <div className="grid min-w-0 gap-2">
      {c.items.length ? <ul aria-label="Tested" className="grid gap-2">{c.items.map((i, n) => <Item key={n} item={i} />)}</ul> : null}
      {Object.entries(c.versions).map(([repo, sha]) => (
        <p key={repo} translate="no" className={`text-xs leading-4 break-all text-wm-subtle ${MONO}`}>{repo} {sha.slice(0, 7)}</p>
      ))}
    </div>
  );
}

const ITEM_COLOUR: Record<CheckItem["status"], string> = { pass: "text-wm-green", fail: "text-wm-red", skip: "text-wm-subtle" };

function Item({ item: i }: { item: CheckItem }) {
  return (
    <li className="grid min-w-0 gap-1 border-l-2 border-wm-border pl-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`text-xs leading-4 ${ITEM_COLOUR[i.status]} ${MONO}`}>{i.status}</span>
        <span className="min-w-0 break-words">{i.title}</span>
        <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{i.where === "live" ? "live" : "copy of the live build"}</span>
      </div>
      {i.proof?.length ? <ClaimProof items={i.proof} /> : null}
    </li>
  );
}

/** The jobs that repair what a check found; a job two problems share is listed once. */
export function FixJobs({ fixes }: { fixes: JobCheckView["fixes"] }) {
  const jobs = new Map(fixes.map((f) => [f.jobId, f.title]));
  if (jobs.size === 0) return null;
  return (
    <div className="grid gap-1">
      <span className={LABEL}>Fix jobs</span>
      <ul className="grid gap-1">{[...jobs].map(([id, title]) => <li key={id}><Link href={jobHref(id)} className={LINK}>{title}</Link><JobEta id={id} /></li>)}</ul>
    </div>
  );
}

export function TodoLinks({ lane, todos }: { lane: Lane; todos: JobCheckView["todos"] }) {
  if (todos.length === 0) return null;
  return (
    <div className="grid gap-1">
      <span className={LABEL}>Steps for you</span>
      <ul className="grid gap-1">{todos.map((t) => <li key={t.id}><Link href={todoHref(lane, t.id)} className={LINK}>{t.title}</Link></li>)}</ul>
    </div>
  );
}

const isSettled = (c: CheckView) => c.status !== "waiting" && c.status !== "checking";

function Outcome({ check: c }: { check: CheckView }) {
  return (
    <>
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium">{STATUS_TEXT[c.status]}</span>
        {c.at ? <time dateTime={c.at} className={`text-xs leading-4 text-wm-subtle ${MONO}`}><When at={c.at} /></time> : null}
      </p>
      {c.reason ? <p className="break-words whitespace-pre-wrap text-wm-muted">{c.reason}</p> : null}
    </>
  );
}

/** The job page's section: what the Taskmaster found when it tested the finished job. */
export function JobCheck({ lane, check: { view, error, retry }, className, style }: { lane: Lane; check: Loaded; className: string; style: React.CSSProperties }) {
  const next = view?.checks.find((c) => !isSettled(c));
  const [last, ...earlier] = view?.checks.filter(isSettled) ?? [];
  return (
    <section aria-label="Taskmaster check" className={`grid min-w-0 gap-2 ${className}`} style={style}>
      <h2 className={H2}>Taskmaster check</h2>
      {error ? <HubFailure text={error} onRetry={retry} /> : null}
      {view === null && !error ? <p role="status" className="text-md text-wm-subtle">Loading the last check…</p> : null}
      {view?.checks.length === 0 ? <p className="text-md text-wm-subtle">The Taskmaster has not looked at this job yet.</p> : null}
      {next ? <Outcome check={next} /> : null}
      {last ? <><Outcome check={last} /><CheckEvidence check={last} /></> : null}
      {view ? <><FixJobs fixes={view.fixes} /><TodoLinks lane={lane} todos={view.todos} /></> : null}
      {earlier.length ? (
        <details>
          <summary className="cursor-pointer text-[13px] leading-5 text-wm-muted focus-visible:outline-2 focus-visible:outline-wm-blue">Earlier checks ({earlier.length})</summary>
          <ul aria-label="Earlier checks" className="grid gap-2 pt-2">
            {earlier.map((c) => <li key={c.id}><Outcome check={c} /></li>)}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
