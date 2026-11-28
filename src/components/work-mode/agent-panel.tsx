"use client";

import * as React from "react";
import { Sparkles } from "lucide-react";
import type { Lane } from "@/lib/ops/lane";

/**
 * The right "Agent" panel: title, a greeting, then whatever the page streams in (suggestions, a project's questions),
 * scoped to one lane and, on the Work tab, one project.
 */
export function AgentPanel({ lane, project, greeting, children }: { lane: Lane; project: string | null; greeting: string; children?: React.ReactNode }) {
  const title = project ?? (lane === "work" ? "Work agent" : "Personal agent");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-wm-border px-4">
        <h2 className="min-w-0 truncate text-md font-medium text-wm-text" title={title}>{title}</h2>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-5">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="grid size-11 place-items-center rounded-full border border-wm-border bg-wm-card" aria-hidden="true">
            <Sparkles className="size-5 text-wm-amber" />
          </span>
          <p className="text-xl font-medium text-wm-text">{greeting}</p>
          <p className="text-md text-wm-muted">
            {project ? `Messages here go to the concierge for ${project}.` : lane === "work" ? "Pick a project to talk about it." : "Ask about your personal tasks."}
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
