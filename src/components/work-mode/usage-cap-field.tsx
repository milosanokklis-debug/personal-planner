"use client";

import * as React from "react";
import type { Lane } from "@/lib/ops/lane";
import { capKey, type WeeklyShare } from "@/lib/ops/projects-shape";
import { BUTTON, INPUT, LABEL, MONO, hubError } from "./bits";

/** The lane's project usage cap (hub v3.31: one setting per lane), with this week's project share. */
export function UsageCapField({ lane, cap, share }: { lane: Lane; cap: number; share: WeeklyShare | null }) {
  const [value, setValue] = React.useState(String(cap));
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  const id = React.useId();
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 100;
  return (
    <form
      className="grid gap-1"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setStatus(null);
        try {
          const res = await fetch("/api/ops/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ [capKey(lane)]: n }) });
          const b = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
          setStatus(res.ok ? { ok: true, text: "Saved." } : { ok: false, text: b.field ? `${b.field} must be a whole number from 0 to 100.` : hubError(b.error, res.status) });
        } catch {
          setStatus({ ok: false, text: "The planner did not answer." });
        }
        setBusy(false);
      }}
    >
      <label htmlFor={id} className={LABEL}>Usage cap for the {lane} lane (% of the week)</label>
      <div className="flex flex-wrap items-center gap-2">
        <input id={id} type="number" inputMode="numeric" min={0} max={100} step={1} required value={value} onChange={(e) => setValue(e.target.value)}
          aria-invalid={!valid} className={`${INPUT} !w-24 ${MONO}`} />
        <button type="submit" disabled={busy || !valid} aria-busy={busy} className={BUTTON}>{busy ? "Saving…" : "Save cap"}</button>
        {share ? <span className={`text-[13px] ${share.over ? "text-wm-red" : "text-wm-muted"} ${MONO}`}>{share.text}</span> : null}
      </div>
      <p role="status" aria-live="polite" className={`text-[13px] ${status?.ok === false ? "text-wm-red" : "text-wm-muted"}`}>{status?.text ?? ""}</p>
    </form>
  );
}
