"use client";

import * as React from "react";
import type { AdminHealth, AdminUsage, DeviceUsage, MetricsSample, UsageBy, UsageRange } from "@ops-hub/client";
import { HEALTH_GROUPS, NONE, USAGE_BY, USAGE_RANGES, agentRows, dailyCost, healthParts, sample, windowDays, type HealthGroup, type HealthTone } from "@/lib/ops/hub-admin-stats";
import { formatCost, formatTokens } from "@/lib/ops/work-mode-usage-stats";
import { hubError } from "./bits";
import { When } from "./display";
import { DayBars, LegendSquare, Sparkline, TONE_FILL, dayLabel } from "./charts";
import { FOCUS, HINT, MONO, NOTE, NO_DATA } from "./dash";
import { Choice, Panel, Windows } from "./usage-panels";

/** A hub read as the panels see it: the value (null: a hub before v3.41), the text of the failure, or both (a failed re-read over the last answer). */
export type Got<T> = { value: T | null; error?: string } | { error: string };

const TABLE = "w-full text-xs leading-4";
const TH = "px-1.5 py-1.5 text-left text-xs leading-4 font-normal text-wm-dash-muted @lg:px-2";
const TD = `px-1.5 py-1.5 text-right text-xs leading-4 text-wm-dash-text @lg:px-2 ${MONO}`;
const WIDE = "hidden @lg:table-cell";
const RULE = "border-b border-wm-dash-line";
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);

/** GET a `{value}` route of the planner. */
export async function getValue<T>(url: string): Promise<Got<T>> {
  try {
    const res = await fetch(url);
    const b = (await res.json().catch(() => ({}))) as { value?: T | null; error?: string };
    return res.ok ? { value: b.value ?? null } : { error: hubError(b.error, res.status) };
  } catch {
    return { error: "The planner did not answer." };
  }
}

/** The usage answer for `by:range`: the server's first answer (agent:7d), then one fetch per choice not yet loaded. */
function useUsage(by: UsageBy, range: UsageRange, initial: Got<AdminUsage>): Got<AdminUsage> | null {
  const key = `${by}:${range}`;
  const [got, setGot] = React.useState<Record<string, Got<AdminUsage>>>({ "agent:7d": initial });
  const loaded = got[key] !== undefined && "value" in got[key];
  React.useEffect(() => {
    if (loaded) return;
    let alive = true;
    void getValue<AdminUsage>(`/api/ops/hub-admin/usage?by=${by}&range=${range}`).then((g) => {
      if (alive) setGot((m) => ({ ...m, [key]: g }));
    });
    return () => {
      alive = false;
    };
  }, [by, range, key, loaded]);
  return got[key] ?? null;
}

const ALERT = "p-3 text-[13px] leading-[18px] text-wm-amber";

/** Loading, error and old-hub (`missing`) lines; `children` for an answer, which shows `empty` when `isEmpty` says so. */
export function States<T>({ got, isEmpty, empty = NO_DATA, missing = NO_DATA, children }: {
  got: Got<T> | null; isEmpty: (v: T) => boolean; empty?: string; missing?: string; children: (v: T) => React.ReactNode;
}) {
  if (got === null) return <p className={NOTE}>Loading…</p>;
  const alert = got.error && <p role="alert" className={ALERT}>{got.error}</p>;
  if (!("value" in got)) return alert;
  const v = got.value;
  return (
    <>
      {alert}
      {v === null ? <p className={NOTE}>{missing}</p> : isEmpty(v) ? <p className={NOTE}>{empty}</p> : children(v)}
    </>
  );
}
const noRows = (u: AdminUsage) => u.rows.length === 0;

function costLabel(days: string[], perDay: number[], total: number): string {
  if (days.length <= 31) return `Cost per day, ${dayLabel(days[0])} to today: ${days.map((d, i) => `${dayLabel(d)} ${formatCost(perDay[i])}`).join(", ")}`;
  const top = perDay.indexOf(Math.max(...perDay));
  return `Cost per day, ${days.length} days to today: ${formatCost(total)} in total, highest ${dayLabel(days[top])} ${formatCost(perDay[top])}`;
}

const rangeChoice = (value: UsageRange, onChange: (v: UsageRange) => void) => (
  <Choice label="Range" options={USAGE_RANGES} value={value} onChange={onChange} />
);

/** Per agent: runs, cost, tokens, turns, success rate, minutes per run and the daily cost over the range. */
export function AgentsPanel({ initial, className = "" }: { initial: Got<AdminUsage>; className?: string }) {
  const [range, setRange] = React.useState<UsageRange>("7d");
  const got = useUsage("agent", range, initial);
  return (
    <Panel title="Agents" extra={rangeChoice(range, setRange)} className={className}>
      <States got={got} isEmpty={noRows}>
        {(u) => (
          <div tabIndex={0} className={`overflow-x-auto px-1 pb-1 ${FOCUS}`}>
            <table className={TABLE}>
              <thead>
                <tr className={RULE}>
                  <th scope="col" className={TH}>Agent</th>
                  <th scope="col" className={`${TH} text-right`}>Runs</th>
                  <th scope="col" className={`${TH} text-right`} title="cost-equivalent, not billed">Cost</th>
                  <th scope="col" className={`${TH} ${WIDE} text-right`}>Tokens</th>
                  <th scope="col" className={`${TH} ${WIDE} text-right`}>Turns</th>
                  <th scope="col" className={`${TH} text-right`}>Success</th>
                  <th scope="col" className={`${TH} text-right`}>Min/run</th>
                  <th scope="col" className={TH}>Trend</th>
                </tr>
              </thead>
              <tbody>
                {agentRows(u).map((r) => (
                  <tr key={r.label} className={`${RULE} last:border-0`}>
                    <th scope="row" translate="no" className={`${TH} max-w-40 break-words text-wm-dash-text ${MONO}`}>{r.label}</th>
                    <td className={TD}>{r.runs}</td>
                    <td className={TD}>{formatCost(r.costUsd)}</td>
                    <td className={`${TD} ${WIDE}`}>{formatTokens(r.tokens)}</td>
                    <td className={`${TD} ${WIDE}`}>{r.turns}</td>
                    <td className={TD}>{pct(r.successRate)}</td>
                    <td className={TD}>{r.minPerRun === null ? "–" : r.minPerRun.toFixed(1)}</td>
                    <td className="px-1.5 py-1.5 @lg:px-2">
                      <Sparkline label={`${r.label} cost per day`} values={r.trend} width={48} height={14} format={formatCost} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </States>
    </Panel>
  );
}

/** Cost by agent, role, lane, repo, model or project over a range: the total, each key's cost and share, cost per day. */
export function CostPanel({ initial, className = "" }: { initial: Got<AdminUsage>; className?: string }) {
  const [by, setBy] = React.useState<UsageBy>("agent");
  const [range, setRange] = React.useState<UsageRange>("7d");
  const got = useUsage(by, range, initial);
  return (
    <Panel title="Cost" extra={rangeChoice(range, setRange)} className={className}>
      <div className="px-3 pt-3">
        <Choice label="Group by" options={USAGE_BY} value={by} onChange={setBy} />
      </div>
      <States got={got} isEmpty={noRows}>
        {(u) => {
          const days = windowDays(u);
          const perDay = dailyCost(u);
          const total = u.totals.cost_usd;
          return (
            <div className="grid gap-3 py-3">
              <p className={`px-3 text-xs leading-4 ${MONO}`}>
                <span className="font-medium text-wm-dash-text">{formatCost(total)}</span>{" "}
                <span className="text-wm-dash-subtle">cost-equivalent, not billed · {u.totals.runs} run{u.totals.runs === 1 ? "" : "s"} · since {dayLabel(u.since_day)}</span>
              </p>
              <div className="px-3">
                <DayBars label={costLabel(days, perDay, total)}
                  days={days} values={perDay} format={formatCost} />
              </div>
              <div tabIndex={0} className={`overflow-x-auto px-1 ${FOCUS}`}>
                <table className={TABLE}>
                  <thead>
                    <tr className={RULE}>
                      <th scope="col" className={`${TH} capitalize`}>{by}</th>
                      <th scope="col" className={`${TH} text-right`}>Runs</th>
                      <th scope="col" className={`${TH} text-right`}>Cost</th>
                      <th scope="col" className={`${TH} text-right`}>Share</th>
                    </tr>
                  </thead>
                  <tbody>
                    {u.rows.map((r) => {
                      const share = total > 0 ? r.cost_usd / total : 0;
                      return (
                        <tr key={r.key ?? NONE} className={`${RULE} last:border-0`}>
                          <th scope="row" translate="no" className={`${TH} max-w-56 break-words text-wm-dash-text ${MONO}`}>{r.key ?? NONE}</th>
                          <td className={TD}>{r.runs}</td>
                          <td className={TD}>{formatCost(r.cost_usd)}</td>
                          <td className={TD}>
                            <span className="inline-flex items-center gap-2">
                              <span aria-hidden className="hidden h-1 w-16 overflow-hidden rounded-tile bg-wm-dash-hover @sm:block">
                                <span className="block h-full rounded-tile bg-wm-lane" style={{ width: `${Math.round(share * 100)}%` }} />
                              </span>
                              {pct(share)}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }}
      </States>
    </Panel>
  );
}

const METRICS: { key: keyof MetricsSample; label: string; format: (v: number) => string }[] = [
  { key: "cpu_pct", label: "CPU", format: (v) => `${Math.round(v)}%` },
  { key: "mem_pct", label: "Memory", format: (v) => `${Math.round(v)}%` },
  { key: "swap_pct", label: "Swap", format: (v) => `${Math.round(v)}%` },
  { key: "disk_free_gb", label: "Disk free", format: (v) => `${Math.round(v)} GB` },
  { key: "load1", label: "Load", format: (v) => v.toFixed(2) },
];

/** Each PC's load now and over the hub's 7 days of heartbeats (hourly), then every PC's Claude usage windows. */
export function PcPanel({ health, windows, now, className = "" }: { health: Got<AdminHealth> | null; windows: Got<DeviceUsage[]>; now: number; className?: string }) {
  return (
    <div className={`grid min-w-0 content-start gap-3 ${className}`}>
      <Panel title="PC">
        <States got={health} isEmpty={(h) => h.devices.length === 0} empty="No devices reported yet.">
          {(h) => (
            <ul className="divide-y divide-wm-dash-line">
              {h.devices.map((d) => {
                const history = sample(d.metrics_history);
                return (
                  <li key={d.id} aria-label={d.name} className="grid gap-1 px-3 py-2">
                    <span className={`flex flex-wrap items-baseline gap-x-2 text-xs leading-4 ${MONO}`}>
                      <span translate="no" className="text-wm-dash-text">{d.name}</span>
                      <span className="text-wm-dash-muted">{d.lane}</span>
                      <span className="text-wm-dash-subtle">{d.last_heartbeat_at ? <>heartbeat <When at={d.last_heartbeat_at} /></> : "no heartbeat"}</span>
                    </span>
                    {d.metrics === null ? <p className={HINT}>No metrics yet.</p> : (
                      <dl className="grid">
                        {METRICS.map((m) => {
                          const v = d.metrics![m.key];
                          return (
                            <div key={m.key} className="flex min-h-7 items-center gap-2 text-xs leading-4">
                              <dt className="w-16 shrink-0 text-wm-dash-muted">{m.label}</dt>
                              <dd className={`w-14 shrink-0 text-wm-dash-text ${MONO}`}>{v === null ? "–" : m.format(v)}</dd>
                              <dd className="min-w-0">
                                <Sparkline label={`${d.name} ${m.label}`} values={history.map((x) => x[m.key])} width={96} height={14} format={m.format} per="hour" />
                              </dd>
                            </div>
                          );
                        })}
                      </dl>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </States>
      </Panel>
      {"error" in windows ? (
        <Panel title="Claude usage per PC"><p role="alert" className={ALERT}>{windows.error}</p></Panel>
      ) : <Windows lane={null} windows={windows.value} now={now} className="" />}
    </div>
  );
}

const TONE_TEXT: Record<HealthTone, string> = { green: "text-wm-green", amber: "text-wm-amber", red: "text-wm-red" };
const GROUP_EMPTY: Partial<Record<HealthGroup, string>> = {
  Devices: "No devices reported yet.", Timers: "No timers reported yet.", Feeds: "No feeds reported yet.", CI: "No CI runs reported yet.", Auditors: "No auditor runs yet.",
};

/** Red, amber or green per part of the hub, with the word and the reason (never colour alone). */
export function HealthPanel({ health, now, className = "" }: { health: Got<AdminHealth> | null; now: number; className?: string }) {
  const at = health && "value" in health && health.value ? <span className={`${HINT} ${MONO}`}><When at={health.value.at} /></span> : null;
  return (
    <Panel title="Health" extra={at} className={className}>
      <States got={health} isEmpty={() => false}>
        {(h) => {
          const parts = healthParts(h, now);
          return HEALTH_GROUPS.map((g) => {
            const rows = parts.filter((p) => p.group === g);
            return (
              <div key={g} className="border-b border-wm-dash-line last:border-0">
                <h3 className="flex min-h-7 items-end px-3 pb-1 text-xs leading-4 font-medium text-wm-dash-muted">{g}</h3>
                {rows.length === 0 ? <p className={`px-3 pb-2 ${HINT}`}>{GROUP_EMPTY[g] ?? NO_DATA}</p> : (
                  <ul className="pb-1">
                    {rows.map((p) => (
                      <li key={p.name} aria-label={p.name} className="grid grid-cols-[auto_3rem_minmax(0,1fr)] items-baseline gap-x-2 px-3 py-1 text-xs leading-4">
                        <LegendSquare fill={TONE_FILL[p.tone]} />
                        <span className={`${TONE_TEXT[p.tone]} ${MONO}`}>{p.tone}</span>
                        <span className="min-w-0">
                          <span translate="no" className={`text-wm-dash-text ${MONO}`}>{p.name}</span>{" "}
                          <span className="text-wm-dash-subtle">{p.reason}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          });
        }}
      </States>
    </Panel>
  );
}
