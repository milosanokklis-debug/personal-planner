"use client";

import * as React from "react";
import Link from "next/link";
import type { Lane, LaneQueue as Queue } from "@ops-hub/client";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { queueGroups, queueReason } from "@/lib/ops/lane-queue";
import { BODY, getJson, H2, MONO } from "./bits";
import { HubFailure } from "./controls";
import { jobHref } from "./shell";
import { failure, useReadNow } from "./use-kanban";

const POLL_MS = 5 * 60_000;
const NOTE = "text-[13px] leading-4 text-wm-muted";

/** The lane's waiting jobs in the order the lane works them, and why each is there; read only while it is open. */
export function LaneQueue({ lane, changes }: { lane: Lane; /** Grows when the owner changed a priority: the order is then a new one. */ changes: number }) {
  const [queue, setQueue] = React.useState<Queue | null>(null);
  const [failed, setFailed] = React.useState<{ text: string; oldHub: boolean } | null>(null);
  const title = React.useRef<HTMLHeadingElement>(null);
  const latest = React.useRef(0);
  const reload = React.useCallback(async () => {
    const mine = (latest.current = changes);
    const r = await getJson<Queue>(`/api/ops/lanes/${lane}/queue`);
    if (mine !== latest.current) return true; // a newer read is on its way
    setFailed(r.ok ? null : { text: failure(r), oldHub: r.code === "old_hub" });
    if (r.ok) setQueue(r.value);
    return r.ok;
  }, [lane, changes]);
  useVisiblePoll(reload, POLL_MS);
  useReadNow(reload);
  const retry = async () => {
    if (await reload()) title.current?.focus(); // the button that had the focus is gone
  };
  return (
    <section aria-labelledby="queue-title" className="grid max-w-3xl gap-3">
      <h2 id="queue-title" ref={title} tabIndex={-1} className={`outline-none ${H2}`}>Queue of the {lane} lane</h2>
      {failed?.oldHub ? <p className={BODY}>The hub needs an update before the queue shows.</p>
        : failed ? <HubFailure title={queue ? "This is the queue as last read." : undefined} text={failed.text} onRetry={retry} /> : null}
      {queue ? <Groups queue={queue} /> : failed ? null : <p role="status" className={NOTE}>Loading the queue...</p>}
    </section>
  );
}

function Groups({ queue }: { queue: Queue }) {
  if (!queue.jobs.length) return <p className={`text-wm-muted ${BODY}`}>No job waits in the {queue.lane} lane.</p>;
  return (
    <>
      <p className={NOTE}>The first of each list starts next, unless its repo, branch or usage limit keeps it waiting.</p>
      {queue.total > queue.jobs.length ? <p className={NOTE}>The first {queue.jobs.length} of {queue.total} waiting jobs.</p> : null}
      {queueGroups(queue.jobs).map((g) => (
        <div key={g.title} className="grid gap-1">
          <h3 className="text-md font-semibold">{g.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{g.jobs.length}</span></h3>
          <ol aria-label={g.title} className="divide-y divide-wm-border rounded-tile border border-wm-border bg-wm-card">
            {g.jobs.map((j, i) => (
              <li key={j.id} className="grid grid-cols-[1.5rem_minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 px-3 py-2">
                <span className={`text-right text-sm leading-[22px] text-wm-subtle ${MONO}`}>{i + 1}</span>
                <Link href={jobHref(j.id)} prefetch={false} className={`justify-self-start [overflow-wrap:anywhere] hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue ${BODY}`}>{j.title}</Link>
                <span className={`text-sm leading-[22px] ${MONO}`}>P{j.priority}</span>
                <span className={`col-span-2 col-start-2 ${NOTE}`}>{queueReason(j)}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </>
  );
}
