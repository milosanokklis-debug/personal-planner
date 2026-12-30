"use client";

import type { DragEvent, ReactNode } from "react";
import Link from "next/link";
import { Hand } from "lucide-react";
import type { Priority } from "@ops-hub/client";
import { PRIORITIES, timeLabel, waitsForOwner, type KanbanCard as Card } from "@/lib/ops/kanban-shape";
import { BODY, MONO } from "./bits";
import { StatusChip } from "./controls";
import { JobEta } from "./eta";
import { jobHref } from "./shell";

type Props = {
  card: Card;
  now: number;
  /** No changes for now: the data is old. */
  disabled: boolean;
  /** The mouse picked the card up, or let it go. */
  onDrag: (dragging: boolean) => void;
};

/** What waits for the owner, in words with a mark, so it reads without colour. */
export function OwnerNeed({ children }: { children: ReactNode }) {
  return <span className="flex items-start gap-1 text-[13px] leading-4 font-semibold text-wm-amber"><Hand aria-hidden className="size-3.5 shrink-0" />{children}</span>;
}

/** Title, need, state, age and ETA; the rest is on the job page. */
export function KanbanCard({ card: c, now, disabled, onDrag }: Props) {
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
    <div {...drag} className={`grid justify-items-start gap-1.5 rounded-tile bg-wm-card ${waitsForOwner(c) ? "border-2 border-wm-amber p-[11px]" : "border border-wm-border p-3"} ${c.closed || disabled ? "" : "md:cursor-grab"}`}>
      {/* not draggable itself: the card is what moves */}
      <Link href={jobHref(c.id)} draggable={false} className={`min-w-0 max-w-full hover:underline [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-wm-blue ${BODY}`}>{c.title}</Link>
      {c.need?.owner ? <OwnerNeed>{c.need.text}</OwnerNeed> : c.need ? <span className="text-[13px] leading-4 text-wm-muted">{c.need.text}</span> : null}
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusChip state={c.job.state} className="h-auto min-h-6" />
        <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{timeLabel(c.job, now)}</span>
      </span>
      <JobEta id={c.id} state={c.job.state} />
    </div>
  );
}

/** Where a dragged card can go: the four priorities, over the top of its own column. The job page's select does the same without a mouse. */
export function PriorityTargets({ current, onDrop }: { current: Priority; onDrop: (p: Priority) => void }) {
  return (
    <div aria-hidden className="sticky top-2 z-10 h-0">
      <div className="grid grid-cols-4 gap-1 rounded-tile border border-wm-border-strong bg-wm-panel p-1">
        {PRIORITIES.map((p) => (
          <div key={p} data-drop-priority={p} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onDrop(p); }}
            onDragEnter={(e) => e.currentTarget.setAttribute("data-over", "")} onDragLeave={(e) => e.currentTarget.removeAttribute("data-over")}
            className={`grid min-h-16 place-items-center rounded-tile border border-dashed border-wm-field-border text-sm text-wm-text data-over:border-solid data-over:border-wm-blue data-over:bg-wm-blue-dim ${MONO}`}>
            <span className="grid justify-items-center">P{p}{p === current ? <span className="text-xs leading-4 text-wm-muted">now</span> : null}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
