"use client";

import * as React from "react";
import Link from "next/link";
import type { PmHealth, PmLogEntry } from "@ops-hub/client";
import { entryWords, logPollMs, pmStatus, runsToday, withNewer, withOlder, type LaneLogData, type LogData, type PmStatus } from "@/lib/ops/pm-log-shape";
import { BODY, H1, H2, LinkedText, MONO, getJson } from "./bits";
import { StatusChip, WmButton } from "./controls";
import { When, useTimes } from "./display";
import { LINK } from "./job-check";
import { kanbanHref } from "./kanban-switcher";
import { jobHref } from "./shell";
import { failure } from "./use-kanban";
import { useLive } from "./use-live";

const at = (url: string, cursor: string) => `${url}${url.includes("?") ? "&" : "?"}${cursor}`;

/** A PM log that stays live: each read asks only for what came after the newest entry; older pages join below. */
export function usePmLog<T extends LogData>(url: string, initial: T | null) {
  const growing = React.useMemo(() => ({ url: (d: T) => at(url, `after=${d.newest}`), join: withNewer<T> }), [url]);
  const { change, ...log } = useLive<T>(url, initial, logPollMs, growing);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  async function loadOlder() {
    if (loading || !log.data?.older) return;
    setLoading(true);
    setError("");
    const r = await getJson<T>(at(url, `before=${log.data.older}`));
    setLoading(false);
    if (r.ok) change((d) => (d ? withOlder(d, r.value) : r.value));
    else setError(failure(r));
  }
  return { ...log, older: { load: loadOlder, loading, error } };
}

const CHIP: Record<PmStatus["key"], React.ComponentProps<typeof StatusChip>> = {
  silent: { state: "failed" }, working: { status: "running" }, capped: { status: "needs_you" }, waiting: { status: "review" }, idle: { status: "idle" }, unknown: { status: "idle" },
};
const RUN = { done: "done", failed: "failed", stopped: "stopped", unknown: "result unknown" } as Partial<Record<string, string>>;

function Time({ iso, className }: { iso: string; className?: string }) {
  const { fullDateTime } = useTimes();
  return <time dateTime={iso} title={fullDateTime(iso)} className={className}><When at={iso} /></time>;
}

/** Whether the PM works, its last run and the runs of today, all as recorded. */
export function PmHealthLine({ health, readAt }: { health: PmHealth; readAt: string }) {
  const { key, label, facts } = pmStatus(health, readAt);
  const last = health.last_run;
  const lastAt = last?.ended_at ?? last?.started_at;
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-wm-muted ${BODY}`}>
      <StatusChip {...CHIP[key]} label={label} />
      {facts.length ? (
        <span className="min-w-0 [overflow-wrap:anywhere]">
          {facts.map((f, i) => <React.Fragment key={i}>{i ? " " : ""}{f.text}{f.at ? <> <Time iso={f.at} /></> : null}</React.Fragment>)}
        </span>
      ) : null}
      {last && lastAt ? <span>Last run <Time iso={lastAt} />: {last.ended_at ? RUN[last.outcome ?? "unknown"] : "started"}</span> : health.state ? <span>No run recorded yet</span> : null}
      {health.state ? <span>{runsToday(health.state, readAt)} of {health.state.limit} runs today</span> : null}
    </span>
  );
}

const TONE = { plain: "text-wm-text", bad: "text-wm-red", owner: "text-wm-amber" };

function Entry({ entry: e, wait }: { entry: PmLogEntry; /** What a message without an answer waits for. */ wait?: string }) {
  const { label, text, tone } = entryWords(e);
  return (
    <li className="grid min-w-0 gap-0.5 border-t border-wm-border py-2 first:border-t-0">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <span className={`font-semibold ${BODY} ${TONE[tone]}`}>{label}</span>
        {e.board_name ? <Link href={kanbanHref(e.board_id)} prefetch={false} className={`min-w-0 [overflow-wrap:anywhere] ${BODY} ${LINK}`}>{e.board_name}</Link> : null}
        <Time iso={e.at} className={`ml-auto shrink-0 text-xs text-wm-subtle ${MONO}`} />
      </div>
      <p className={`whitespace-pre-wrap [overflow-wrap:anywhere] text-wm-muted ${BODY}`}>
        <LinkedText text={text} />
        {e.job_id ? <> <Link href={jobHref(e.job_id)} prefetch={false} aria-label={`Job of: ${text}`} className={LINK}>Job</Link></> : null}
      </p>
      {wait ? <p className="text-[13px] leading-5 text-wm-subtle">{wait}</p> : null}
    </li>
  );
}

/** The entries of a log, the newest on top. `waits`: by the time a message was sent. */
export function PmLog({ log, label, waits, className = "" }: { log: ReturnType<typeof usePmLog>; label: string; waits?: Map<string, string>; className?: string }) {
  const { data, stale, older } = log;
  const { shortDateTime } = useTimes();
  return (
    <div role="log" aria-label={label} tabIndex={0} className={`min-w-0 rounded-tile border border-wm-border bg-wm-panel px-4 py-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue ${className}`}>
      {stale ? <p className="py-1 text-[13px] leading-5 text-wm-amber">{data ? `${stale} This is the log as read ${shortDateTime(data.readAt)}.` : stale}</p> : null}
      {data || stale ? null : <p aria-busy="true" className="py-1 text-md leading-5 text-wm-subtle">Loading the log…</p>}
      {data && !data.entries.length ? <p className="py-1 text-md leading-5 text-wm-subtle">Nothing recorded yet.</p> : null}
      {data?.entries.length ? <ol>{data.entries.map((e) => <Entry key={e.seq} entry={e} wait={e.source === "message" ? waits?.get(e.at) : undefined} />)}</ol> : null}
      {data?.older ? (
        <div className="grid justify-items-start gap-1 border-t border-wm-border py-2">
          <WmButton onClick={older.load} disabled={older.loading}>{older.loading ? "Loading…" : "Load older"}</WmButton>
          {older.error ? <p role="alert" className="text-[13px] leading-5 text-wm-red">{older.error}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** What the PMs of one lane were woken for, did and said, in one list, with each board's health above it. */
export function LanePmLogPane({ initial }: { initial: LaneLogData }) {
  const log = usePmLog(`/api/ops/pm/log?lane=${initial.lane}`, initial);
  const { lane, boards, readAt } = log.data ?? initial;
  return (
    <section aria-labelledby="pm-logs-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="pm-logs-title" className={H1}>PM logs</h1>
        <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{lane} lane</span>
        <Link href={`/ops/work-mode/kanban?lane=${lane}`} prefetch={false} className={`ml-auto inline-flex min-h-11 items-center text-md md:min-h-8 ${LINK}`}>Kanban</Link>
      </header>
      <div className="grid max-w-5xl gap-4 px-4 py-4 md:px-6">
        {boards.length ? (
          <ul aria-label="Is each PM working?" className="grid gap-3">
            {boards.map((b) => (
              <li key={b.id} className="grid min-w-0 justify-items-start gap-1">
                <Link href={kanbanHref(b.id)} prefetch={false} className={`inline-flex min-h-11 items-center [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8 ${H2}`}>{b.name}</Link>
                <PmHealthLine health={b.health} readAt={readAt} />
              </li>
            ))}
          </ul>
        ) : <p className={`text-wm-muted ${BODY}`}>No board of this lane has a PM.</p>}
        <PmLog log={log} label={`PM logs of the ${lane} lane`} />
      </div>
    </section>
  );
}
