"use client";

import * as React from "react";
import type { AdminUsage, UsageBy, UsageRange } from "@ops-hub/client";
import { NONE, USAGE_BY, USAGE_RANGES, agentRows, dailyCost, windowDays } from "@/lib/ops/hub-admin-stats";
import { formatCost, formatTokens } from "@/lib/ops/work-mode-usage-stats";
import { hubError } from "./bits";
import { DayBars, Sparkline, dayLabel } from "./charts";
import { MONO, NOTE, NO_DATA } from "./dash";
import { Choice, Panel } from "./usage-panels";

/** A hub read as the panels see it: the value (null: a hub before v3.41), or the text of the failure. */
export type Got<T> = { value: T | null } | { error: string };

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

/** Loading, error and empty lines; `children` only for an answer with rows. */
function States({ got, children }: { got: Got<AdminUsage> | null; children: (u: AdminUsage) => React.ReactNode }) {
  if (got === null) return <p className={NOTE}>Loading…</p>;
  if ("error" in got) return <p role="alert" className="p-3 text-[13px] leading-[18px] text-wm-amber">{got.error}</p>;
  if (!got.value || got.value.rows.length === 0) return <p className={NOTE}>{NO_DATA}</p>;
  return children(got.value);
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
      <States got={got}>
        {(u) => (
          <div className="overflow-x-auto px-1 pb-1">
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
                      <Sparkline label={`${r.label} cost per day`} values={r.trend} width={64} height={14} format={formatCost} />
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
  const extra = (
    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 py-1.5">
      <Choice label="Group by" options={USAGE_BY} value={by} onChange={setBy} />
      {rangeChoice(range, setRange)}
    </div>
  );
  return (
    <Panel title="Cost" extra={extra} className={className}>
      <States got={got}>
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
                <DayBars label={`Cost per day, ${dayLabel(days[0])} to today: ${days.map((d, i) => `${dayLabel(d)} ${formatCost(perDay[i])}`).join(", ")}`}
                  days={days} values={perDay} format={formatCost} />
              </div>
              <div className="overflow-x-auto px-1">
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
