"use client";

import * as React from "react";
import Link from "next/link";
import { MAX_CLOSED, groupBy, groupTitle, type Card, type Overview } from "@/lib/ops/work-mode-overview";
import { OLD_HUB_TIMELINE_TEXT, buildTimeline, byDay, statusOf, type EndedJobs, type StatusKey } from "@/lib/ops/work-mode-timeline";
import { BODY, H2, MONO, getJson } from "./bits";
import { When, useZone } from "./display";
import { BoardJobPanel } from "./board-job-panel";
import { JobMark } from "./checked-mark";
import { HubFailure, WmButton } from "./controls";
import { JobEta } from "./eta";
import { TIMELINE_STATUS } from "./timeline-status";

const NEWEST = 30;
const TITLES = 3;

type Answer = { key: string } & ({ ended: EndedJobs } | { error: string });

/** The project's ended jobs, read again when the Board is; the last answer stays while a new one loads. */
function useEndedJobs(ov: Overview, project: string, routine: boolean) {
  const [answer, setAnswer] = React.useState<Answer | null>(null);
  const [tries, retry] = React.useReducer((n: number) => n + 1, 0);
  const key = `${ov.lane} ${project}`;
  React.useEffect(() => {
    const ctl = new AbortController();
    const q = new URLSearchParams({ lane: ov.lane, project, ...(routine ? { routine: "1" } : {}) });
    void getJson<EndedJobs>(`/api/ops/board/timeline?${q}`, ctl.signal).then((r) => {
      if (ctl.signal.aborted) return;
      setAnswer({ key, ...(r.ok ? { ended: r.value } : { error: r.code === OLD_HUB_TIMELINE_TEXT ? r.code : r.error }) });
    });
    return () => ctl.abort();
  }, [ov, project, routine, key, tries]);
  return { answer: answer?.key === key ? answer : null, retry: () => { setAnswer(null); retry(); } };
}

type OpenJob = { job: string | null; onJob: (id: string | null) => void };

/** One project's jobs on one line: what ended by date, what happens now, what is next, with a summary on top. Reads only. */
export function BoardTimeline({ ov, project, routine, back, ...open }: { ov: Overview; project: string; routine: boolean; back: React.ComponentProps<typeof Link> } & OpenJob) {
  const { answer, retry } = useEndedJobs(ov, project, routine);
  const title = groupTitle(ov, project);
  return (
    <div className="px-4 py-4 md:px-6">
      <Link {...back} className="inline-flex min-h-11 items-center text-[13px] leading-4 text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">All projects</Link>
      <h2 className={`pb-3 break-words ${H2}`}>{title}</h2>
      {!answer ? <p role="status" className="text-[13px] text-wm-subtle">Loading the timeline…</p>
        : "error" in answer ? <HubFailure title="Could not load the timeline." text={answer.error} onRetry={retry} />
        : <TimelineBody key={project} ov={ov} project={project} title={title} ended={answer.ended} {...open} />}
    </div>
  );
}

function TimelineBody({ ov, project, title, ended, job, onJob }: { ov: Overview; project: string; title: string; ended: EndedJobs } & OpenJob) {
  const zone = useZone();
  const [older, showOlder] = React.useState(false);
  const endedHead = React.useRef<HTMLHeadingElement>(null);
  const nowHead = React.useRef<HTMLHeadingElement>(null);
  const nextHead = React.useRef<HTMLHeadingElement>(null);
  const t = buildTimeline(ov, project, ended.cards);
  if (!older && t.ended.slice(0, -NEWEST).some((c) => c.id === job)) showOlder(true);
  const hidden = older ? 0 : Math.max(0, t.ended.length - NEWEST);
  const goTo = (head: React.RefObject<HTMLHeadingElement | null>) => {
    head.current?.scrollIntoView({ block: "start" });
    head.current?.focus({ preventScroll: true });
  };
  const list = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const rows = list.current;
    if (!job || !rows) return;
    return () => [...rows.querySelectorAll<HTMLElement>("[data-job]")].find((el) => el.dataset.job === job)?.focus({ preventScroll: true });
  }, [job]);
  const row = (c: Card) => <JobRow key={c.id} card={c} open={c.id === job} onOpen={() => onJob(c.id)} />;
  const empty = t.ended.length + t.now.length + t.next.length === 0;
  const finished = t.ended.filter((c) => c.state === "done");
  return (
    <>
      <ul aria-label={`Summary of ${title}`} className="grid gap-3 md:grid-cols-3">
        <SummaryBlock name="Finished" count={finished.length} cards={t.ended} usual="finished" titles={finished.slice(-TITLES).reverse()} onJump={() => goTo(endedHead)} />
        <SummaryBlock name="Happening now" count={t.now.length} cards={t.now} usual="running" titles={t.now.slice(0, TITLES)} onJump={() => goTo(nowHead)} />
        <SummaryBlock name="Next" count={t.next.length} cards={t.next} usual="planned" titles={t.next.slice(0, TITLES)} onJump={() => goTo(nextHead)} />
      </ul>
      {ended.capped ? <p role="status" className="pt-3 text-[13px] text-wm-amber">Showing the newest {MAX_CLOSED} ended jobs. Older ones are left out.</p> : null}
      <div className="gap-6 pt-6 lg:grid lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div ref={list} className="min-w-0">
          {empty ? <p className="text-[13px] text-wm-subtle">{ov.projects.some((p) => p.id === project) ? "No jobs in this project yet." : "No jobs of this repo outside a project. A project's jobs are on its own timeline."}</p> : (
            <>
              <Part name="Finished" head={endedHead} empty="Nothing finished yet.">
                {hidden ? <li className="pb-3 pl-10"><WmButton onClick={() => { showOlder(true); endedHead.current?.focus({ preventScroll: true }); }}>Show older jobs ({hidden})</WmButton></li> : null}
                {byDay(t.ended.slice(hidden), zone).map((d) => (
                  <li key={d.key}>
                    <h4 className={`pt-2 pb-1 pl-10 text-xs leading-4 text-wm-muted ${MONO}`}>{d.title}</h4>
                    <ol>{d.cards.map(row)}</ol>
                  </li>
                ))}
              </Part>
              <Part name="Happening now" head={nowHead} empty="Nothing is running right now.">{t.now.map(row)}</Part>
              <Part name="Next" head={nextHead} empty="Nothing is planned yet.">{t.next.map(row)}</Part>
            </>
          )}
        </div>
        <div className="lg:sticky lg:top-18 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto">
          {job ? <BoardJobPanel key={job} card={[...t.ended, ...t.now, ...t.next].find((c) => c.id === job) ?? null} version={ended} onClose={() => onJob(null)} />
            : empty ? null : <p className="hidden rounded-tile border border-dashed border-wm-border-strong p-4 text-[13px] leading-5 text-wm-subtle lg:block">Click a job to read what it was for and what was done.</p>}
        </div>
      </div>
    </>
  );
}

const inWords = (key: StatusKey, n: number) => `${n} ${key === "idea" && n > 1 ? "ideas" : TIMELINE_STATUS[key].word.toLowerCase()}`;

function SummaryBlock({ name, count, cards, usual, titles, onJump }: { name: string; count: number; cards: Card[]; usual: StatusKey; titles: Card[]; onJump: () => void }) {
  const others = [...groupBy(cards, statusOf)].filter(([k]) => k !== usual).map(([k, list]) => inWords(k, list.length)).join(", ");
  return (
    <li className="grid min-w-0 content-start gap-1.5 rounded-tile border border-wm-border bg-wm-card p-3">
      <button type="button" onClick={onJump} className="wm-hover flex min-h-11 items-center justify-between gap-3 rounded-tile text-left hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">
        <span className="text-sm leading-5 font-medium">{name}</span>
        <span className={`text-lg leading-6 tabular-nums ${MONO}`}>{count}</span>
      </button>
      {others ? <p className="text-[13px] leading-5 text-wm-muted">{others}</p> : null}
      {titles.length ? <ul className="grid gap-1">{titles.map((c) => <li key={c.id} className="truncate text-[13px] leading-5 text-wm-subtle">{c.title}</li>)}</ul> : null}
    </li>
  );
}

function Part({ name, head, empty, children }: { name: string; head: React.Ref<HTMLHeadingElement>; empty: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className="relative pb-5 before:absolute before:inset-y-0 before:left-[13px] before:w-px before:bg-wm-border-strong last:pb-0">
      <h3 id={id} ref={head} tabIndex={-1} className="relative w-fit scroll-mt-28 bg-wm-panel py-1 pr-3 text-sm leading-5 font-semibold outline-none focus-visible:outline-2 focus-visible:outline-wm-blue">{name}</h3>
      {React.Children.toArray(children).length ? <ol>{children}</ol> : <p className="py-2 pl-10 text-[13px] text-wm-subtle">{empty}</p>}
    </section>
  );
}

function JobRow({ card: c, open, onOpen }: { card: Card; open: boolean; onOpen: () => void }) {
  const { word, icon: Icon, cls } = TIMELINE_STATUS[statusOf(c)];
  const at = c.column === "done" ? c.closedAt : c.createdAt;
  return (
    <li>
      <button type="button" data-job={c.id} aria-expanded={open} onClick={onOpen} className="wm-hover grid min-h-11 w-full grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 rounded-tile py-1.5 text-left hover:bg-wm-card aria-expanded:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue">
        <span className={`relative grid size-7 place-items-center rounded-full border border-wm-border-strong bg-wm-panel ${cls}`}><Icon aria-hidden className="size-4" /></span>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 pt-0.5 pr-2">
          <span className={`text-xs leading-4 md:w-44 md:shrink-0 ${cls}`}>{word}</span>
          <span className={`min-w-0 break-words max-md:w-full md:flex-1 ${BODY}`}>{c.title}</span>
          <JobMark job={c} compact />
          <JobEta id={c.id} state={c.state} />
          {at ? <span className={`shrink-0 text-xs leading-4 text-wm-subtle ${MONO}`}>{c.column === "done" ? null : "Added "}<time dateTime={at}><When at={at} /></time></span> : null}
        </span>
      </button>
    </li>
  );
}
