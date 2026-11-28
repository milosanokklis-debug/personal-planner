"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import type { Lane } from "@/lib/ops/lane";
import { cn } from "@/lib/utils";
import { Thread } from "./thread";

const LANES: { lane: Lane; label: string; href: string }[] = [
  { lane: "work", label: "Work", href: "/ops/work-mode/work" },
  { lane: "personal", label: "Personal", href: "/ops/work-mode/personal" },
];

/** The engine switch: a radio group (arrow keys move and select) that opens the Work or Personal page and thread. */
export function EngineSwitch({ lane }: { lane: Lane }) {
  const router = useRouter();
  const pathname = usePathname();
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (i: number) => {
    refs.current[i]?.focus();
    // From the overview both lanes are a page away; on a lane page, the other lane is.
    const { href } = LANES[i];
    if (pathname !== href && !pathname.startsWith(`${href}/`)) router.push(href);
  };
  return (
    <div role="radiogroup" aria-label="Engine" className="inline-flex rounded-tile border border-wm-border bg-wm-card p-0.5">
      {LANES.map((l, i) => {
        const on = l.lane === lane;
        return (
          <button
            key={l.lane}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => pick(i)}
            onKeyDown={(e) => {
              if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"].includes(e.key)) {
                e.preventDefault();
                pick((i + 1) % LANES.length);
              }
            }}
            className={cn(
              "rounded-tile px-3 py-1 text-sm text-wm-muted transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-wm-blue",
              on && "bg-wm-blue text-wm-frame",
            )}
          >
            {l.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The right "Agent" panel: the engine switch, a greeting, what the page streams in (a project's questions or project
 * shortcuts), then the thread scoped to the lane and, on the Work tab, the project.
 */
export function AgentPanel({ lane, project, greeting, configured, children }: {
  lane: Lane; project: string | null; greeting: string; configured: boolean; children?: React.ReactNode;
}) {
  const title = project ?? (lane === "work" ? "Work agent" : "Personal agent");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div data-panel-header className="flex h-14 shrink-0 items-center gap-2 border-b border-wm-border px-4">
        <h2 className="min-w-0 flex-1 truncate text-md font-medium text-wm-text" title={title}>{title}</h2>
        <EngineSwitch lane={lane} />
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4 pt-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="grid size-11 place-items-center rounded-full border border-wm-border bg-wm-card" aria-hidden="true">
            <Sparkles className="size-5 text-wm-amber" />
          </span>
          <p className="text-xl font-medium text-wm-text">{greeting}</p>
          <p className="text-md text-wm-muted">
            {project ? `Messages here go to the concierge for ${project}.` : lane === "work" ? "Pick a project to open its thread." : "Ask about your personal tasks."}
          </p>
        </div>
        {children}
        <Thread key={`${lane}:${project ?? ""}`} lane={lane} project={project} configured={configured} />
      </div>
    </div>
  );
}
