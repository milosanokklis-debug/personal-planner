"use client";

import * as React from "react";
import Link from "next/link";
import type { Auditor, AuditorPatch, AuditorsResponse, FindingsResponse, Job, SweepReport } from "@ops-hub/client";
import { AUDITOR_KEYS, CADENCES, TEST_RUN_KEYS, findingGroups, freedMbSince, prLabel, type FindingRow } from "@/lib/ops/hub-admin-stats";
import { formatCost } from "@/lib/ops/work-mode-usage-stats";
import { hubError, shortDateTime, stateLabel } from "./bits";
import { WmButton, WmInput } from "./controls";
import { CHIP, FOCUS, HINT, LINK, MONO, NOTE } from "./dash";
import { States, getValue, type Got } from "./hub-admin-panels";
import { jobHref } from "./shell";
import { Choice, Panel } from "./usage-panels";
import { ClaimProof } from "@/components/ops/job-proofs";

export const NO_AUDITORS = "This hub has no auditors yet.";
const OWNER_ONLY = "Only the owner can change auditors.";
const PILL = `wm-hover min-h-6 rounded-tile border px-2 text-xs leading-4 font-medium disabled:opacity-50 ${FOCUS}`;
const ON = "border-wm-lane bg-wm-lane-dim text-wm-dash-text";
const OFF = "border-wm-dash-line text-wm-dash-muted hover:bg-wm-dash-hover";
const SELFTEST: Record<"passed" | "failed", string> = { passed: "text-wm-green", failed: "text-wm-red" };

type Sent<T> = { ok: true; value: T } | { ok: false; error: string };

/** Hub v3.54: why an auditor cannot start; a refused run_now's error starts with `<reason>:`, last_skip_reason is one of these. */
const BLOCKED: Record<string, string> = {
  kill_switch: "the kill switch is on",
  disabled: "the auditor is off",
  selftest_failed: "its self-test failed",
  job_open: "one of its jobs is still open",
};

/** PATCH or POST a planner route; the hub's answer, or the error text (a hub refusing the planner means a non-owner caller). */
async function write<T>(url: string, body: unknown, method: string): Promise<Sent<T>> {
  try {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const b = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (res.ok) return { ok: true, value: b };
    const blocked = res.status === 409 ? BLOCKED[b.error?.split(":")[0] ?? ""] : undefined;
    if (blocked) return { ok: false, error: `Not started: ${blocked}.` };
    return { ok: false, error: b.error === "hub_unauthorized" || b.error === "owner_only" ? OWNER_ONLY : hubError(b.error, res.status) };
  } catch {
    return { ok: false, error: "The planner did not answer." };
  }
}

/** One request at a time; the caller applies the answer, a failure keeps the old value and shows its text; focus comes back after. */
function useWrite() {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const focused = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (busy || !focused.current) return;
    focused.current.focus();
    focused.current = null;
  }, [busy]);
  const send = async <T,>(url: string, body: unknown, apply: (v: T) => void, method = "PATCH") => {
    focused.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    setBusy(true);
    setError(null);
    const r = await write<T>(url, body, method);
    setBusy(false);
    if (r.ok) apply(r.value);
    else setError(r.error);
  };
  return { busy, error, send };
}

function Switch({ label, on, disabled, onClick }: { label: string; on: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    // raw: an on/off switch pill in the dash palette (role=switch), not a push button
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={onClick} className={`${PILL} ${on ? ON : OFF}`}>
      {on ? "on" : "off"}
    </button>
  );
}

const hubJob = (id: string) => `${jobHref(id)}?lane=hub`;
const when = (iso: string | null, none: string) => (iso ? shortDateTime(iso) : none);

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-6 items-baseline gap-2 text-xs leading-4">
      <dt className="w-20 shrink-0 text-wm-dash-muted">{term}</dt>
      <dd className={`min-w-0 break-words text-wm-dash-text ${MONO}`}>{children}</dd>
    </div>
  );
}

/** Hub v3.56: lane-sweep's real sweeps of the last period_days; mem and swap from the latest one. */
interface SweepStats {
  last_run_at: string; runs: number; scheduled: number; early: number; manual: number; freed_count: number; freed_mb: number;
  mem_before: number | null; mem_after: number | null; swap_before: number | null; swap_after: number | null; period_days: number;
}

// shortcut: running_test (hub v3.49), last_skip_* (v3.54) and stats.sweep (v3.56) are not in the vendored client 0.19.0; drop this type with the next client.
type AuditorRowValue = Auditor & {
  running_test?: boolean; last_skip_reason?: string | null; last_skip_at?: string | null; stats: Auditor["stats"] & { sweep?: SweepStats | null };
};

const pct = (v: number | null) => (v === null ? "?" : `${Math.round(v)}%`);

/** lane-sweep's runs from the sweeps table; a hub before v3.56 sends no stats.sweep: no runs yet. */
function SweepFacts({ s }: { s: SweepStats | null | undefined }) {
  if (!s) return <Fact term="Sweeps"><span className="text-wm-dash-subtle">no runs yet</span></Fact>;
  const kinds = [`${s.scheduled} scheduled`, `${s.early} early`, ...(s.manual ? [`${s.manual} manual`] : [])].join(", ");
  return (
    <>
      <Fact term="Last sweep">{shortDateTime(s.last_run_at)}</Fact>
      <Fact term="Sweeps">
        {s.runs} runs ({kinds}) <span className="text-wm-dash-subtle">in {s.period_days} days</span>
      </Fact>
      <Fact term="Freed">{s.freed_count} items, {+s.freed_mb.toFixed(1)} MB</Fact>
      <Fact term="Memory">{pct(s.mem_before)} to {pct(s.mem_after)}</Fact>
      <Fact term="Swap">{pct(s.swap_before)} to {pct(s.swap_after)}</Fact>
    </>
  );
}

function AuditorRow({ a, onAnswer }: { a: AuditorRowValue; onAnswer: (a: AuditorRowValue) => void }) {
  const { busy, error, send } = useWrite();
  const [requested, setRequested] = React.useState(false);
  const [target, setTarget] = React.useState("");
  const [tested, setTested] = React.useState(false);
  const testRun = () => {
    setTested(true);
    void send<Job>(`/api/ops/hub-admin/auditors/${a.key}/test`, { target: target.trim() }, (j) => onAnswer({ ...a, running_job_id: j.id, running_test: true }), "POST");
  };
  const change = (body: AuditorPatch) => {
    setTested(false);
    void send<Auditor>(`/api/ops/hub-admin/auditors/${a.key}`, body, (n) => {
      setRequested(body.run_now === true);
      onAnswer(n);
    });
  };
  const t = a.selftest;
  const details = t.details ? Object.values(t.details).map((v) => (typeof v === "string" ? v : JSON.stringify(v))).join("; ") : "";
  return (
    <li aria-label={a.key} className="grid gap-2 px-3 py-2">
      <fieldset disabled={busy} className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <legend className="sr-only">{a.key} controls</legend>
        <span translate="no" className={`min-w-24 text-xs leading-4 text-wm-dash-text ${MONO}`}>{a.key}</span>
        <Switch label={a.key} on={a.enabled} disabled={busy} onClick={() => change({ enabled: !a.enabled })} />
        <Choice label={`${a.key} cadence`} options={CADENCES} value={a.cadence} onChange={(cadence) => cadence !== a.cadence && change({ cadence })} />
        <WmButton disabled={busy} onClick={() => change({ run_now: true })}>Run now</WmButton>
        {TEST_RUN_KEYS.includes(a.key) && (
          <span className="flex items-center gap-2">
            <WmInput type="text" aria-label={`${a.key} test target`} value={target} onChange={(e) => setTarget(e.target.value)} maxLength={300}
              placeholder="target, e.g. agents/ops-builder.md" autoComplete="off" spellCheck={false} translate="no" invalid={tested && error !== null} className="w-56" />
            <WmButton busy={busy && tested} disabled={!target.trim() || a.running_job_id !== null} onClick={testRun}>
              Test run
            </WmButton>
          </span>
        )}
        <span role="status" className="text-xs leading-4 text-wm-dash-muted">
          {a.running_test && a.running_job_id ? <Link href={hubJob(a.running_job_id)} className={LINK}>test running</Link> : requested ? "Run requested." : ""}
        </span>
      </fieldset>
      {error && <p role="alert" className="text-[13px] leading-[18px] text-wm-amber">{error}</p>}
      <dl className="grid gap-x-6 @2xl:grid-cols-2">
        <Fact term="Last run">{when(a.last_run_at, "never")}</Fact>
        <Fact term="Next run">{when(a.next_run_at, "not scheduled")}</Fact>
        {a.last_skip_reason && (
          <Fact term="Skipped">
            {BLOCKED[a.last_skip_reason] ?? a.last_skip_reason}
            {a.last_skip_at && <span className="text-wm-dash-subtle"> {shortDateTime(a.last_skip_at)}</span>}
          </Fact>
        )}
        <Fact term="Target">
          {a.current_target === null ? "none" : a.running_job_id ? (
            <Link href={hubJob(a.running_job_id)} className={LINK}>{a.current_target}</Link>
          ) : a.current_target}
        </Fact>
        <Fact term="Fix jobs">{a.stats.fix_jobs_started} started / {a.stats.fix_jobs_merged} merged</Fact>
        {a.key === "lane-sweep" && <SweepFacts s={a.stats.sweep} />}
        <Fact term="Cost">
          {a.key === "lane-sweep" ? "no model cost" : formatCost(a.stats.cost_usd)}{" "}
          <span className="text-wm-dash-subtle">{a.key === "lane-sweep" ? "·" : "total ·"} fixes {formatCost(a.stats.fix_cost_usd)}</span>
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

const FILTERS = ["all", ...AUDITOR_KEYS] as const;
type Filter = (typeof FILTERS)[number];
const HUB_CAP = 200;
const AFTER_FIX: Record<NonNullable<FindingRow["after_fix"]> | "pending" | "insufficient_runs", [string, string]> = {
  improved: ["Improved", "bg-wm-green-dim text-wm-green"],
  no_change: ["No change", "bg-wm-dash-hover text-wm-dash-text"],
  worse: ["Worse", "bg-wm-red-dim text-wm-red"],
  insufficient_runs: ["Too few runs", "bg-wm-amber-dim text-wm-amber"],
  pending: ["Pending", "bg-wm-dash-hover text-wm-dash-muted"],
};

/** The answer for a filter: the server's first answer (all), then one fetch per filter not yet loaded. */
function useFindings(filter: Filter, initial: Got<FindingsResponse>): Got<FindingsResponse> | null {
  const [got, setGot] = React.useState<Partial<Record<Filter, Got<FindingsResponse>>>>({ all: initial });
  const loaded = got[filter] !== undefined && "value" in got[filter];
  React.useEffect(() => {
    if (loaded) return;
    let alive = true;
    void getValue<FindingsResponse>(`/api/ops/hub-admin/findings${filter === "all" ? "" : `?auditor=${filter}`}`).then((g) => {
      if (alive) setGot((m) => ({ ...m, [filter]: g }));
    });
    return () => {
      alive = false;
    };
  }, [filter, loaded]);
  return got[filter] ?? null;
}

function Finding({ f }: { f: FindingRow }) {
  const badge = f.after_fix_note === "insufficient_runs" ? "insufficient_runs" : f.after_fix ?? (f.fix_job ? "pending" : null);
  const prs = f.fix_job ? (f.fix_job.pr_urls.length > 0 ? f.fix_job.pr_urls : f.fix_job.pr_url ? [f.fix_job.pr_url] : []) : [];
  return (
    <li aria-label={f.summary} className="grid gap-1 py-1.5">
      <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="min-w-0 break-words text-[13px] leading-[18px] text-wm-dash-text">{f.summary}</span>
        {badge && <span className={`${CHIP} ${AFTER_FIX[badge][1]}`} title="Result after the fix">{AFTER_FIX[badge][0]}</span>}
        {!f.proof && <span className={`${CHIP} bg-wm-amber-dim text-wm-amber`} title="Filed before proofs were required (hub v3.79)">Unproven</span>}
      </span>
      {f.proof && <ClaimProof items={f.proof} />}
      <span className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 ${HINT} ${MONO}`}>
        <span translate="no">{f.auditor}</span>
        <span className="text-wm-dash-muted">{f.state}</span>
        <span>{shortDateTime(f.created_at)}</span>
        {f.fix_job ? (
          <Link href={hubJob(f.fix_job.id)} className={`${LINK} inline-flex min-h-6 items-center text-wm-dash-text`}>
            {f.fix_job.id} <span className="text-wm-dash-muted">{stateLabel(f.fix_job.state)}</span>
          </Link>
        ) : <span>no fix job</span>}
        {prs.map((u) => (
          <a key={u} href={u} target="_blank" rel="noreferrer" className={`${LINK} inline-flex min-h-6 items-center text-wm-dash-text`}>{prLabel(u)}</a>
        ))}
      </span>
    </li>
  );
}

/** The auditors' findings by target, with the owner's notes on each target, their fix jobs and PRs and the after-fix result. */
export function FindingsList({ initial, className = "" }: { initial: Got<FindingsResponse>; className?: string }) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const got = useFindings(filter, initial);
  return (
    <Panel title="Findings" className={className}>
      <div className="px-3 pt-3">
        <Choice label="Auditor" options={FILTERS} value={filter} onChange={setFilter} />
      </div>
      <States got={got} isEmpty={(r) => r.findings.length === 0 && r.target_notes.length === 0} empty="No findings yet." missing={NO_AUDITORS}>
        {(r) => (
          <>
            {r.findings.length >= HUB_CAP && <p className={NOTE}>The hub sends at most {HUB_CAP}: showing the newest {HUB_CAP}.</p>}
            <ul className="divide-y divide-wm-dash-line">
              {findingGroups(r).map((g) => (
                <li key={g.target} aria-label={g.target} className="grid gap-1 px-3 py-2">
                  <h3 translate="no" className={`min-w-0 break-words text-xs leading-4 font-medium text-wm-dash-muted ${MONO}`}>{g.target}</h3>
                  {g.notes.map((n) => (
                    <p key={n.id} className="min-w-0 break-words border-l-2 border-wm-dash-line pl-2 text-xs leading-4 text-wm-dash-text">
                      {n.text} <span className={`${HINT} ${MONO}`}>{n.auditor}, {shortDateTime(n.created_at)}</span>
                    </p>
                  ))}
                  {g.findings.length > 0 && <ul>{g.findings.map((f) => <Finding key={f.id} f={f} />)}</ul>}
                </li>
              ))}
            </ul>
          </>
        )}
      </States>
    </Panel>
  );
}

const mb = (v: number | null) => (v === null ? "–" : `${Math.round(v)} MB`);
const TH = "px-1.5 py-1.5 text-left text-xs leading-4 font-normal text-wm-dash-muted @lg:px-2";
const TD = `px-1.5 py-1.5 text-xs leading-4 text-wm-dash-text @lg:px-2 ${MONO}`;

/** lane-sweep's reports from every PC, newest first, with the MB freed by real sweeps in the last 7 days. */
export function SweepHistory({ initial, names, now, className = "" }: {
  initial: Got<{ sweeps: SweepReport[] }>; names: Record<string, string>; now: number; className?: string;
}) {
  const device = (id: string) => names[id] ?? (id.length > 12 ? `${id.slice(0, 8)}…` : id);
  return (
    <Panel title="Sweep history" className={className}>
      <States got={initial} isEmpty={(r) => r.sweeps.length === 0} empty="No sweeps yet." missing={NO_AUDITORS}>
        {(r) => (
          <>
            <p className={`px-3 pt-3 text-xs leading-4 ${MONO}`}>
              <span className="font-medium text-wm-dash-text">{mb(freedMbSince(r.sweeps, now, 7))}</span>{" "}
              <span className="text-wm-dash-subtle">freed in the last 7 days</span>
            </p>
            <div tabIndex={0} className={`overflow-x-auto px-1 pb-1 ${FOCUS}`}>
              <table className="w-full text-xs leading-4">
                <thead>
                  <tr className="border-b border-wm-dash-line">
                    <th scope="col" className={TH}>Date</th>
                    <th scope="col" className={TH}>Device</th>
                    <th scope="col" className={`${TH} text-right`}>Freed</th>
                    <th scope="col" className={`${TH} text-right`}>MB</th>
                  </tr>
                </thead>
                <tbody>
                  {r.sweeps.map((w) => (
                    <tr key={w.id} className="border-b border-wm-dash-line last:border-0">
                      <td className={TD}>{shortDateTime(w.created_at)}</td>
                      <td className={TD} translate="no" title={w.device_id}>
                        {device(w.device_id)}
                        {w.dry_run && <span className={`${CHIP} ml-2 bg-wm-dash-hover text-wm-dash-muted`}>dry run</span>}
                      </td>
                      <td className={`${TD} text-right`}>{w.freed_count ?? "–"}</td>
                      <td className={`${TD} text-right`}>{mb(w.freed_mb)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </States>
    </Panel>
  );
}
