"use client";

import type { DragEvent } from "react";
import Link from "next/link";
import type { Priority } from "@ops-hub/client";
import { PRIORITIES, timeLabel, type KanbanCard as Card } from "@/lib/ops/kanban-shape";
import { BODY, MONO } from "./bits";
import { StatusChip, WmSelect } from "./controls";
import { JobEta } from "./eta";
import { jobHref } from "./shell";

const FOCUS = "focus-visible:outline-2 focus-visible:outline-wm-blue";

type Props = {
  card: Card;
  now: number;
  /** No changes for now: the data is old. */
  disabled: boolean;
  onPriority: (p: Priority) => void;
  /** The mouse picked the card up, or let it go. */
  onDrag: (dragging: boolean) => void;
};

export function KanbanCard({ card: c, now, disabled, onPriority, onDrag }: Props) {
  const drag = c.closed ? {} : {
    draggable: !disabled,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", c.title); // Firefox starts no drag without data
      setTimeout(() => onDrag(true)); // Chrome ends a drag whose start changes the page
    },
    onDragEnd: () => onDrag(false),
  };
  return (
    <div {...drag} className={`grid justify-items-start gap-1.5 rounded-tile border border-wm-border bg-wm-card p-3 ${c.closed || disabled ? "" : "md:cursor-grab"}`}>
      {/* not draggable itself: the card is what moves */}
      <Link href={jobHref(c.id)} draggable={false} className={`min-w-0 max-w-full hover:underline [overflow-wrap:anywhere] ${FOCUS} ${BODY}`}>{c.title}</Link>
      <StatusChip state={c.job.state} className="h-auto min-h-6" />
      <JobEta id={c.id} state={c.job.state} />
      {c.need ? <span className={`text-[13px] leading-4 ${c.need.owner ? "font-semibold text-wm-amber" : "text-wm-muted"}`}>{c.need.text}</span> : null}
      <span className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4 text-wm-subtle ${MONO}`}>
        {c.closed ? <span>P{c.priority}</span> : (
          <WmSelect aria-label={`Priority of ${c.title}`} value={c.priority} disabled={disabled} onChange={(e) => onPriority(Number(e.target.value) as Priority)} className="w-auto">
            {PRIORITIES.map((p) => <option key={p} value={p}>P{p}</option>)}
          </WmSelect>
        )}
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

/** Where a dragged card can go: the four priorities, over the top of its own column. The card's select does the same without a mouse. */
export function PriorityTargets({ onDrop }: { onDrop: (p: Priority) => void }) {
  return (
    <div aria-hidden className="sticky top-2 z-10 h-0">
      <div className="grid grid-cols-4 gap-1 rounded-tile border border-wm-border-strong bg-wm-panel p-1">
        {PRIORITIES.map((p) => (
          <div key={p} data-drop-priority={p} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onDrop(p); }}
            onDragEnter={(e) => e.currentTarget.setAttribute("data-over", "")} onDragLeave={(e) => e.currentTarget.removeAttribute("data-over")}
            className={`grid min-h-16 place-items-center rounded-tile border border-dashed border-wm-field-border text-sm text-wm-text data-over:border-solid data-over:border-wm-blue data-over:bg-wm-blue-dim ${MONO}`}>
            P{p}
          </div>
        ))}
      </div>
    </div>
  );
}
