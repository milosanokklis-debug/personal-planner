"use client";

import * as React from "react";
import type { Lane } from "@/lib/ops/lane";
import { capKey, type WeeklyShare } from "@/lib/ops/projects-shape";
import { LABEL, MONO, hubError } from "./bits";
import { When } from "./display";
import { StackedBar } from "./charts";
import { WmButton, WmInput } from "./controls";

/** The lane's project usage cap (hub v3.31: one setting per lane), with this week's project share. */
export function UsageCapField({ lane, cap, share }: { lane: Lane; cap: number; share: WeeklyShare | null }) {
  const [value, setValue] = React.useState(String(cap));
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState<{ ok: boolean; text: string } | null>(null);
  const id = React.useId();
  const statusId = React.useId();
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
        <WmInput id={id} type="number" inputMode="numeric" min={0} max={100} step={1} required value={value} onChange={(e) => setValue(e.target.value)}
          invalid={!valid || status?.ok === false} aria-describedby={statusId} className={`!w-24 ${MONO}`} />
        <WmButton type="submit" disabled={!valid} busy={busy}>{busy ? "Saving…" : "Save cap"}</WmButton>
        {share ? <span className={`text-[13px] ${share.over ? "text-wm-red" : "text-wm-muted"} ${MONO}`}>{share.text}</span> : null}
      </div>
      {share ? <CapStatus share={share} /> : null}
      <p id={statusId} role="status" aria-live="polite" className={`text-[13px] ${status?.ok === false ? "text-wm-red" : "text-wm-muted"}`}>{status?.text ?? ""}</p>
    </form>
  );
}

/** Whether the listener holds project jobs back now, and until when; repeating jobs are change jobs, never held. */
function CapStatus({ share: { pct, cap, until } }: { share: WeeklyShare }) {
  const used = pct === null ? null : Math.round(pct);
  return (
    <div className="grid max-w-md gap-1 text-[13px]">
      {used === null ? null : (
        <StackedBar label={`Project share against the ${cap}% cap`}
          parts={[{ key: "share", label: "Projects", count: used, tone: until ? "red" : "blue" }, { key: "left", label: "Left under the cap", count: Math.max(0, cap - used), tone: "plain" }]} />
      )}
      {until ? (
        <>
          <p className="text-wm-red">Project jobs are on hold until <When at={until * 1000} style="week" named /></p>
          <p className="text-wm-muted">Your own and repeating jobs still run</p>
        </>
      ) : <p className="text-wm-muted">{used === null ? "No usage reading yet: the cap is not applied" : `Project jobs run: ${used}% of ${cap}% used`}</p>}
    </div>
  );
}
