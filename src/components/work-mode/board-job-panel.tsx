"use client";

import * as React from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { Dialog } from "radix-ui";
import type { Job } from "@/lib/ops/job-state";
import type { Card } from "@/lib/ops/work-mode-overview";
import { jobStory, statusOf } from "@/lib/ops/work-mode-timeline";
import { H2, MONO, getJson } from "./bits";
import { When } from "./display";
import { PrLinks, Repos } from "./board-columns";
import { JobMark } from "./checked-mark";
import { HubFailure } from "./controls";
import { JobEta } from "./eta";
import { ProjectDoc } from "./project-doc";
import { jobHref } from "./shell";
import { TIMELINE_STATUS } from "./timeline-status";

const WIDE = "(min-width: 1024px)";
const subscribeWide = (cb: () => void) => {
  const mq = window.matchMedia?.(WIDE);
  mq?.addEventListener("change", cb);
  return () => mq?.removeEventListener("change", cb);
};
const isWide = () => window.matchMedia?.(WIDE).matches ?? true;

const CLOSE = "wm-hover grid size-11 shrink-0 place-items-center rounded-tile hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue md:size-8";
const TITLE = `min-w-0 flex-1 self-center break-words outline-none ${H2}`;

type Props = { /** The open job; null when the URL names one that is not on this timeline. */ card: Card | null; /** Changes when the timeline was read again: the job is too. */ version: unknown; onClose: () => void };

/** The open job beside the timeline, or as a full-height sheet below the desktop width. Reads only. */
export function BoardJobPanel({ card, version, onClose }: Props) {
  const wide = React.useSyncExternalStore(subscribeWide, isWide, () => true);
  const title = card?.title ?? "Job";
  const body = card ? <JobStory card={card} version={version} /> : <p className="text-[13px] text-wm-subtle">This job is not on this board.</p>;
  if (wide) return <SidePanel title={title} onClose={onClose}>{body}</SidePanel>;
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) onClose(); }}>
      <Dialog.Portal container={document.querySelector<HTMLElement>(".wm-root")}>
        <Dialog.Content aria-describedby={undefined} onCloseAutoFocus={(e) => e.preventDefault()} className="fixed inset-0 z-[60] flex h-dvh flex-col bg-wm-panel text-wm-text outline-none">
          <div className="flex items-start gap-3 border-b border-wm-border py-2 pr-2 pl-4">
            <Dialog.Title className={TITLE}>{title}</Dialog.Title>
            <Dialog.Close aria-label="Close job" className={CLOSE}><X aria-hidden className="size-4" /></Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{body}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function SidePanel({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const id = React.useId();
  const head = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => head.current?.focus({ preventScroll: true }), []);
  const onEscape = React.useEffectEvent((e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented) onClose(); });
  React.useEffect(() => {
    const listen = (e: KeyboardEvent) => onEscape(e);
    document.addEventListener("keydown", listen);
    return () => document.removeEventListener("keydown", listen);
  }, []);
  return (
    <aside aria-labelledby={id} className="rounded-tile border border-wm-border-strong bg-wm-card">
      <div className="flex items-start gap-3 border-b border-wm-border py-2 pr-2 pl-4">
        <h3 id={id} ref={head} tabIndex={-1} className={TITLE}>{title}</h3>
        <button type="button" aria-label="Close job" onClick={onClose} className={CLOSE}><X aria-hidden className="size-4" /></button>
      </div>
      <div className="px-4 py-4">{children}</div>
    </aside>
  );
}

function JobStory({ card, version }: { card: Card; version: unknown }) {
  const [answer, setAnswer] = React.useState<{ job: Job } | { error: string } | null>(null);
  const [tries, retry] = React.useReducer((n: number) => n + 1, 0);
  React.useEffect(() => {
    const ctl = new AbortController();
    void getJson<{ job: Job }>(`/api/ops/jobs/${encodeURIComponent(card.id)}`, ctl.signal).then((r) => {
      if (!ctl.signal.aborted) setAnswer(r.ok ? r.value : { error: r.error });
    });
    return () => ctl.abort();
  }, [card.id, version, tries]);
  if (!answer) return <p role="status" className="text-[13px] text-wm-subtle">Loading the job…</p>;
  if ("error" in answer) return <HubFailure title="Could not load this job." text={answer.error} onRetry={() => { setAnswer(null); retry(); }} />;
  const { purpose, outcome, startedAt } = jobStory(answer.job);
  const { word, icon: Icon, cls } = TIMELINE_STATUS[statusOf(card)];
  const ended = card.column === "done";
  const added = startedAt ? null : card.createdAt;
  return (
    <div className="grid gap-5">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-[13px] leading-5 [&_dt]:text-wm-subtle">
        <Fact name="Status"><span className="flex flex-wrap items-center gap-x-3"><span className={`inline-flex items-center gap-1.5 ${cls}`}><Icon aria-hidden className="size-4" />{word}</span><JobMark job={card} /></span></Fact>
        {startedAt ? <Fact name="Started"><Time at={startedAt} /></Fact> : null}
        {added ? <Fact name="Added"><Time at={added} /></Fact> : null}
        {ended ? null : <Fact name="ETA"><JobEta id={card.id} state={card.state} full /></Fact>}
        {ended ? <Fact name={card.state === "done" ? "Finished" : "Ended"}>{card.closedAt ? <Time at={card.closedAt} /> : "Date not recorded"}</Fact> : null}
        {card.repo ? <Fact name="Repos"><span className={`grid text-xs leading-5 ${MONO}`}><Repos card={card} /></span></Fact> : null}
        {card.prUrls.length ? <Fact name="Pull requests"><span className="flex flex-wrap gap-x-3"><PrLinks card={card} /></span></Fact> : null}
      </dl>
      <Story title="What it was for" text={purpose} />
      <Story title={ended ? "What was done" : "Latest update"} text={outcome} />
      <Link href={jobHref(card.id)} className="inline-flex min-h-11 w-fit items-center text-[13px] text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue md:min-h-8">Open the full job page</Link>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: React.ReactNode }) => <><dt>{name}</dt><dd className="min-w-0">{children}</dd></>;
const Time = ({ at }: { at: string }) => <time dateTime={at}><When at={at} /></time>;

function Story({ title, text }: { title: string; text: string }) {
  return (
    <section className="grid min-w-0 gap-1.5 text-[13px] leading-5">
      <h4 className="font-semibold">{title}</h4>
      <ProjectDoc doc={text} empty="Nothing was written down." />
    </section>
  );
}
