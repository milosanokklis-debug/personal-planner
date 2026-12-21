"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { LABEL_PRESETS, NO_LABEL } from "@/lib/ops/project-labels";
import { postJson } from "./bits";
import { StatusChip, WmSelect } from "./controls";

const CUSTOM = "*custom";

/** The owner's label (hub v3.87) as a neutral chip; nothing without one. */
export function LabelChip({ label, className }: { label: string | null | undefined; className?: string }) {
  return label ? <StatusChip label={label} className={className} /> : null;
}

/** Sets or clears a project's label, then re-renders the page and the sidebar on the server. */
export function LabelPicker({ id, title, label }: { id: string; title: string; label: string | null | undefined }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const choices = [...new Set<string>([...LABEL_PRESETS, ...(label ? [label] : [])])];
  const choose = async (value: string) => {
    const next = value === CUSTOM ? window.prompt(`A label for "${title}": up to 24 of a-z, 0-9, space or -`) : value === NO_LABEL ? null : value;
    if (value === CUSTOM && next === null) return;
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/ops/projects/${encodeURIComponent(id)}`, { label: next }, "PATCH");
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  };
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <WmSelect aria-label={`Label of ${title}`} value={label ?? NO_LABEL} disabled={busy} onChange={(e) => void choose(e.target.value)} className="h-8 w-auto py-0">
        <option value={NO_LABEL}>No label</option>
        {choices.map((l) => <option key={l} value={l}>{l}</option>)}
        <option value={CUSTOM}>Custom…</option>
      </WmSelect>
      {error ? <span role="alert" className="text-md text-wm-red">{error}</span> : null}
    </span>
  );
}
