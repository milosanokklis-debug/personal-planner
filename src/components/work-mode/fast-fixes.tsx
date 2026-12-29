"use client";

import type { FastFix, FastFixState } from "@ops-hub/client";
import { safeHref } from "@/lib/ops/labels";
import { BODY, H2, MONO } from "./bits";

const STATE: Record<FastFixState, string> = {
  open: "Open, not merged yet",
  merged: "Merged, waits for the permanent fix",
  closed: "Closed, the permanent fix is in",
  undone: "Undone",
  dropped: "Dropped, never merged",
};

/** The small fixes DevOps merged early in a managed project, each with its PRs; nothing without any (or from a hub before v3.115). */
export function FastFixes({ fixes }: { fixes: FastFix[] | undefined }) {
  if (!fixes?.length) return null;
  return (
    <section aria-labelledby="fast-fixes" className="grid max-w-3xl gap-2">
      <h2 id="fast-fixes" className={H2}>Fast fixes</h2>
      <ul className="grid gap-2">
        {fixes.map((f) => (
          <li key={f.id} className="grid gap-1 rounded-tile border border-wm-border bg-wm-card p-3">
            <span className={`[overflow-wrap:anywhere] ${BODY}`}>{f.reason}</span>
            <span className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-4 text-wm-muted ${MONO}`}>
              <span>{STATE[f.state] ?? f.state}</span>
              <PrLink kind="Fast" url={f.fast_pr} reason={f.reason} />
              <PrLink kind="Permanent" url={f.permanent_pr} reason={f.reason} />
              <PrLink kind="Undo" url={f.undo_pr} reason={f.reason} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function PrLink({ kind, url, reason }: { kind: string; url: string | null; reason: string }) {
  const href = safeHref(url);
  if (!href) return null;
  const n = /\/pull\/(\d+)/.exec(href)?.[1];
  const label = `${kind} PR${n ? ` #${n}` : ""}`;
  return <a href={href} target="_blank" rel="noreferrer" aria-label={`${label} of ${reason}`} className="text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{label}</a>;
}
