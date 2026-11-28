import * as React from "react";
import type { Failure } from "@/lib/ops/work-mode-shape";

/** The reference's two big cards (Total / Impact): icon + title, a large number, a sentence below. */
export function BigStat({ icon, title, value, children }: { icon: React.ReactNode; title: string; value: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex h-[168px] flex-col rounded-tile border border-wm-border bg-wm-card motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300">
      <div className="flex h-12 items-center gap-2.5 border-b border-wm-border px-4">
        {icon}
        <h2 className="text-xl font-medium text-wm-text">{title}</h2>
      </div>
      <div className="flex flex-1 flex-col justify-center gap-1.5 px-5">
        <p className="text-[40px] font-semibold leading-none tracking-tight text-wm-text tabular-nums">{value}</p>
        <p className="truncate text-body text-wm-muted">{children}</p>
      </div>
    </section>
  );
}

/** A small number card for the row under the big cards. */
export function MiniStat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex h-[84px] flex-col justify-between rounded-tile border border-wm-border bg-wm-card px-4 py-3">
      <p className="font-mono text-2xs uppercase tracking-[0.14em] text-wm-subtle">{label}</p>
      <p className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums text-wm-text">{value}</span>
        {hint ? <span className="truncate text-xs text-wm-subtle">{hint}</span> : null}
      </p>
    </div>
  );
}

/** A number or a dash when its hub block failed. */
export const num = (v: number | null | undefined) => (v === null || v === undefined ? "–" : v.toLocaleString("en-US"));

const WHY: Record<Failure, string> = {
  unavailable: "The hub did not answer. Try again in a minute.",
  not_configured: "The hub is not configured for this planner.",
  unauthorized: "The hub refused the planner's service token.",
  hub_error: "The hub answered with an error (see the server log).",
};

/** Shown in place of a widget whose hub call failed; the rest of the page still works. */
export function HubUnavailable({ reason, height = 120 }: { reason?: Failure; height?: number }) {
  return (
    <div role="status" style={{ minHeight: height }} className="flex flex-col justify-center gap-1 rounded-tile border border-dashed border-wm-amber/40 bg-wm-amber-dim/40 px-4 text-sm">
      <p className="font-medium text-wm-amber">Hub unavailable</p>
      <p className="text-wm-muted">{WHY[reason ?? "unavailable"]}</p>
    </div>
  );
}
