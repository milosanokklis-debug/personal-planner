"use client";

import * as React from "react";
import type { Auditor, AuditorPatch, AuditorsResponse } from "@ops-hub/client";
import { CADENCES } from "@/lib/ops/hub-admin-stats";
import { formatCost } from "@/lib/ops/work-mode-usage-stats";
import { hubError, shortDateTime } from "./bits";
import { FOCUS, HINT, LINK, MONO } from "./dash";
import { ALERT, States, type Got } from "./hub-admin-panels";
import { Choice, Panel } from "./usage-panels";

export const NO_AUDITORS = "This hub has no auditors yet.";
const OWNER_ONLY = "Only the owner can change auditors.";
const PILL = `wm-hover min-h-6 rounded-tile border px-2 text-xs leading-4 font-medium disabled:opacity-50 ${FOCUS}`;
const ON = "border-wm-lane bg-wm-lane-dim text-wm-dash-text";
const OFF = "border-wm-dash-line text-wm-dash-muted hover:bg-wm-dash-hover";
const SELFTEST: Record<"passed" | "failed", string> = { passed: "text-wm-green", failed: "text-wm-red" };

type Sent<T> = { ok: true; value: T } | { ok: false; error: string };

/** PATCH a planner route; the hub's answer, or the error text (a hub refusing the planner means a non-owner caller). */
async function patch<T>(url: string, body: unknown): Promise<Sent<T>> {
  try {
    const res = await fetch(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const b = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.ok) return { ok: true, value: b };
    return { ok: false, error: b.error === "hub_unauthorized" ? OWNER_ONLY : hubError(b.error, res.status) };
  } catch {
    return { ok: false, error: "The planner did not answer." };
  }
}

/** One request at a time; the caller applies the answer, a failure keeps the old value and shows its text. */
function useWrite() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const send = async <T,>(url: string, body: unknown, apply: (v: T) => void) => {
    setBusy(true);
    setError(null);
    const r = await patch<T>(url, body);
    setBusy(false);
    if (r.ok) apply(r.value);
    else setError(r.error);
  };
  return { busy, error, send };
}

function Switch({ label, on, disabled, onClick }: { label: string; on: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick} className={`${PILL} ${on ? ON : OFF}`}>
      {on ? "on" : "off"}
    </button>
  );
}

const when = (iso: string | null, none: string) => (iso ? shortDateTime(iso) : none);

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-6 items-baseline gap-2 text-xs leading-4">
      <dt className="w-20 shrink-0 text-wm-dash-muted">{term}</dt>
      <dd className={`min-w-0 break-words text-wm-dash-text ${MONO}`}>{children}</dd>
    </div>
  );
}

function AuditorRow({ a, onAnswer }: { a: Auditor; onAnswer: (a: Auditor) => void }) {
  const { busy, error, send } = useWrite();
  const change = (body: AuditorPatch) => void send<Auditor>(`/api/ops/hub-admin/auditors/${a.key}`, body, onAnswer);
  const t = a.selftest;
  const details = t.details ? Object.values(t.details).map(String).join("; ") : "";
  return (
    <li aria-label={a.key} className="grid gap-2 px-3 py-2">
      <fieldset disabled={busy} className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <legend className="sr-only">{a.key} controls</legend>
        <span translate="no" className={`min-w-24 text-xs leading-4 text-wm-dash-text ${MONO}`}>{a.key}</span>
        <Switch label={a.key} on={a.enabled} disabled={busy} onClick={() => change({ enabled: !a.enabled })} />
        <Choice label={`${a.key} cadence`} options={CADENCES} value={a.cadence} onChange={(cadence) => cadence !== a.cadence && change({ cadence })} />
        <button type="button" disabled={busy} onClick={() => change({ run_now: true })} className={`${PILL} ${OFF}`}>Run now</button>
      </fieldset>
      {error && <p role="alert" className={`${ALERT} p-0`}>{error}</p>}
      <dl className="grid gap-x-6 @2xl:grid-cols-2">
        <Fact term="Last run">{when(a.last_run_at, "never")}</Fact>
        <Fact term="Next run">{when(a.next_run_at, "not scheduled")}</Fact>
        <Fact term="Target">
          {a.current_target === null ? "none" : a.running_job_id ? (
            <a href={`/ops/work-mode/job/${a.running_job_id}?lane=hub`} className={LINK}>{a.current_target}</a>
          ) : a.current_target}
        </Fact>
        <Fact term="Fix jobs">{a.stats.fix_jobs_started} started / {a.stats.fix_jobs_merged} merged</Fact>
        <Fact term="Cost">
          {formatCost(a.stats.cost_usd)} <span className="text-wm-dash-subtle">total · fixes {formatCost(a.stats.fix_cost_usd)}</span>
        </Fact>
        <Fact term="Self-test">
          {t.state === null ? <span className="text-wm-dash-subtle">not run yet</span> : (
            <>
              <span className={SELFTEST[t.state]}>{t.state}</span>
              {t.at && <span className="text-wm-dash-subtle"> {shortDateTime(t.at)}</span>}
              {details && <span className="block text-wm-dash-subtle">{details}</span>}
            </>
          )}
        </Fact>
      </dl>
    </li>
  );
}

/** The global kill switch: turning it on pauses every auditor and asks first; turning it off does not. */
function KillSwitch({ on, onAnswer }: { on: boolean; onAnswer: (r: AuditorsResponse) => void }) {
  const { busy, error, send } = useWrite();
  const flip = () => {
    if (!on && !window.confirm("Pause every auditor? No audit or sweep starts until you turn the kill switch off.")) return;
    void send<AuditorsResponse>("/api/ops/hub-admin/auditors", { kill_switch: !on }, onAnswer);
  };
  return (
    <span className="flex items-center gap-2">
      {error && <span role="alert" className="text-xs leading-4 text-wm-amber">{error}</span>}
      {on && <span className="text-xs leading-4 font-medium text-wm-amber">Auditors paused</span>}
      <span className={HINT}>Kill switch</span>
      <Switch label="Kill switch" on={on} disabled={busy} onClick={flip} />
    </span>
  );
}

/** Each auditor's switch, cadence and Run now with its runs, target, fix jobs, cost and self-test; the kill switch on top. */
export function AuditorsPanel({ initial, className = "" }: { initial: Got<AuditorsResponse>; className?: string }) {
  const [got, setGot] = React.useState(initial);
  const value = "value" in got ? got.value : null;
  const replace = (n: Auditor) =>
    setGot((g) => ("value" in g && g.value ? { value: { ...g.value, auditors: g.value.auditors.map((x) => (x.key === n.key ? n : x)) } } : g));
  return (
    <Panel title="Auditors" className={className}
      extra={value && <KillSwitch on={value.kill_switch} onAnswer={(r) => setGot({ value: r })} />}>
      <States got={got} isEmpty={(v) => v.auditors.length === 0} missing={NO_AUDITORS} empty={NO_AUDITORS}>
        {(v) => (
          <ul className="divide-y divide-wm-dash-line">
            {v.auditors.map((a) => (
              <AuditorRow key={a.key} a={a} onAnswer={replace} />
            ))}
          </ul>
        )}
      </States>
    </Panel>
  );
}
