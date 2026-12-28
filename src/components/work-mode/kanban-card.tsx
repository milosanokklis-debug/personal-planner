"use client";

import Link from "next/link";
import { timeLabel, type KanbanCard as Card } from "@/lib/ops/kanban-shape";
import { BODY, MONO } from "./bits";
import { StatusChip } from "./controls";
import { jobHref } from "./shell";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-wm-blue";

export function KanbanCard({ card: c, now }: { card: Card; now: number }) {
  return (
    <div className="grid justify-items-start gap-1.5 rounded-tile border border-wm-border bg-wm-card p-3">
      <Link href={jobHref(c.id)} className={`min-w-0 max-w-full hover:underline [overflow-wrap:anywhere] ${FOCUS} ${BODY}`}>{c.title}</Link>
      <StatusChip state={c.job.state} />
      {c.need ? <span className={`text-[13px] leading-4 ${c.need.owner ? "font-semibold text-wm-amber" : "text-wm-muted"}`}>{c.need.text}</span> : null}
      <span className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4 text-wm-subtle ${MONO}`}>
        <span>P{c.priority}</span>
        <span>{timeLabel(c.job, now)}</span>
        {c.prUrls.map((u) => {
          const n = /\/pull\/(\d+)/.exec(u)?.[1];
          const pr = n ? `PR #${n}` : "PR";
          return <a key={u} href={u} target="_blank" rel="noreferrer" aria-label={`${pr} of ${c.title}`} className={`text-wm-blue hover:underline ${FOCUS}`}>{pr}</a>;
        })}
      </span>
    </div>
  );
}
