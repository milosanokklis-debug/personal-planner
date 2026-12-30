"use client";

import * as React from "react";
import Link from "next/link";
import type { BoardOverview } from "@ops-hub/client";
import { openNeeds, overviewGroups, planToApprove, type OverviewData } from "@/lib/ops/overview-shape";
import { canChat, pmText } from "@/lib/ops/pm-chat-shape";
import { BODY, H1, H2, LABEL, MONO } from "./bits";
import { When, useTimes } from "./display";
import { HubFailure, StatusChip } from "./controls";
import { Summary } from "./kanban-pane";
import { EtaPlans, JobEta } from "./eta";
import { LINK } from "./job-check";
import { ManagedMark, kanbanHref } from "./kanban-switcher";
import { PmChat } from "./pm-chat";
import { jobHref } from "./shell";
import { useLive } from "./use-live";

const POLL_MS = 30_000;
const NEED = { question: "Needs your answer", helpmee: "Needs your help", approval: "Needs your approval" } as const;

/** Every project and standing board of the three lanes, the ones that wait for the owner first. */
export function OverviewPane({ initial }: { initial: OverviewData }) {
  const { shortDateTime } = useTimes();
  const { data, stale, reload } = useLive("/api/ops/overview", initial, () => POLL_MS);
  /** The board whose chat is open; one at a time. */
  const [chat, setChat] = React.useState<string | null>(null);
  const title = React.useRef<HTMLHeadingElement>(null);
  const { boards, readAt, etas } = data ?? initial;
  const retry = async () => {
    if (await reload()) title.current?.focus(); // the button that had the focus is gone
  };
  return (
    <EtaPlans value={etas ?? null}>
    <section aria-labelledby="overview-title" className="h-full overflow-y-auto">
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="overview-title" ref={title} tabIndex={-1} className={`outline-none ${H1}`}>Overview</h1>
        <Link href="/ops/work-mode/readiness" prefetch={false} className={`inline-flex min-h-11 items-center text-md md:min-h-8 ${LINK}`}>Is AI-managed mode ready?</Link>
      </header>
      <div className="grid gap-6 px-4 py-4 md:px-6">
        {stale ? <HubFailure title={stale} text={`These are the boards as read ${shortDateTime(readAt)}. The page keeps trying.`} action="Try again" onRetry={retry} /> : null}
        {boards.length ? null : <p className={`text-wm-muted ${BODY}`}>No boards yet.</p>}
        {overviewGroups(boards).map((g) => (
          <section key={g.key} aria-labelledby={`group-${g.key}`} className="grid min-w-0 gap-2">
            <h2 id={`group-${g.key}`} className={H2}>{g.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{g.boards.length}</span></h2>
            <div className="grid items-start gap-3 xl:grid-cols-2">
              {g.boards.map((b) => <BoardCard key={b.id} board={b} chatOpen={chat === b.id} onChat={() => setChat((c) => (c === b.id ? null : b.id))} />)}
            </div>
          </section>
        ))}
      </div>
    </section>
    </EtaPlans>
  );
}

function BoardCard({ board: b, chatOpen, onChat }: { board: BoardOverview; chatOpen: boolean; onChat: () => void }) {
  const { items } = b.needs_owner;
  const more = openNeeds(b) - items.length;
  const { running } = b.progress;
  return (
    <article aria-labelledby={`board-${b.id}`} className={`grid min-w-0 gap-3 rounded-tile border border-wm-border bg-wm-card p-3 ${chatOpen ? "xl:col-span-2" : ""}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id={`board-${b.id}`} className={`min-w-0 [overflow-wrap:anywhere] ${H2}`}>
          {/* prefetch off: a prefetch must not read boards nobody opened */}
          <Link href={kanbanHref(b.id)} prefetch={false} className="inline-flex min-h-11 items-center hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">{b.name}</Link>
        </h3>
        <span className={`text-xs leading-4 text-wm-muted ${MONO}`}>{b.lane}</span>
        {b.mode === "managed" ? <ManagedMark /> : null}
        {running ? <StatusChip status="running" label={`${running} running`} className="ml-auto" /> : null}
      </div>
      <Summary goal={b.goal} overview={b} />
      {planToApprove(b) ? <Link href={`${kanbanHref(b.id)}#plan`} prefetch={false} className={`justify-self-start font-semibold ${BODY} ${LINK}`}>Plan to approve</Link> : null}
      {items.length || more > 0 ? (
        <ul className={`grid gap-1 ${BODY}`}>
          {items.map((i) => (
            <li key={`${i.kind} ${i.job_id}`} className="[overflow-wrap:anywhere]">
              <span className="text-wm-amber">{NEED[i.kind]}: </span><Link href={jobHref(i.job_id)} prefetch={false} className={LINK}>{i.title}</Link>
              <JobEta id={i.job_id} />
            </li>
          ))}
          {more > 0 ? <li className="text-wm-muted">and {more} more on the board</li> : null}
        </ul>
      ) : null}
      {b.pm ? (
        <div className="grid gap-0.5">
          <p className={LABEL}>PM, <time dateTime={b.pm.at}><When at={b.pm.at} /></time></p>
          <p className={`line-clamp-3 [overflow-wrap:anywhere] text-wm-muted ${BODY}`}>{pmText(b.pm.text)}</p>
        </div>
      ) : <p className="text-[13px] text-wm-subtle">No PM activity yet</p>}
      {canChat(b) ? <PmChat heading="h4" board={b} open={chatOpen} onToggle={onChat} /> : null}
    </article>
  );
}
