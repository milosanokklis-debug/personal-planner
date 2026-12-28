"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import type { BoardOverview } from "@ops-hub/client";
import { boardsByLane } from "@/lib/ops/kanban-shape";
import { H2 } from "./bits";

export const kanbanHref = (id: string) => `/ops/work-mode/kanban/${encodeURIComponent(id)}`;

export function ManagedMark() {
  return <span className="shrink-0 rounded-tile border border-wm-border px-1.5 text-xs leading-5 text-wm-muted">AI-managed</span>;
}

/** Every board as a link, by lane, behind one disclosure. */
export function BoardSwitcher({ boards, current }: { boards: BoardOverview[]; current?: string }) {
  const summary = React.useRef<HTMLElement>(null);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDetailsElement>) => {
    if (e.key !== "Escape" || !e.currentTarget.open) return;
    e.currentTarget.open = false;
    summary.current?.focus();
  };
  return (
    <details onKeyDown={onKeyDown} className="relative ml-auto text-[13px] leading-4">
      <summary ref={summary} className="flex min-h-11 cursor-pointer items-center gap-1 rounded-tile px-1 text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
        Switch board<ChevronDown aria-hidden className="size-3.5" />
      </summary>
      <nav aria-label="Boards" className="absolute right-0 z-20 grid max-h-[60dvh] w-72 max-w-[calc(100vw-2rem)] gap-2 overflow-y-auto rounded-tile border border-wm-border bg-wm-panel p-2">
        {boardsByLane(boards).map((l) => (
          <div key={l.lane}>
            <h2 className={`px-2 ${H2}`}>{l.title}</h2>
            <ul>
              {l.boards.map((b) => (
                <li key={b.id}>
                  {/* prefetch off: a prefetch must not read boards nobody opened */}
                  <Link href={kanbanHref(b.id)} prefetch={false} aria-current={b.id === current ? "page" : undefined}
                    className="wm-hover flex min-h-11 items-center gap-2 rounded-tile px-2 text-wm-muted hover:bg-wm-card hover:text-wm-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue aria-[current=page]:font-semibold aria-[current=page]:text-wm-text md:min-h-9">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{b.name}</span>
                    {b.mode === "managed" ? <ManagedMark /> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </details>
  );
}
