"use client";

import * as React from "react";
import Link from "next/link";
import type { DeviceUsage } from "@ops-hub/client";
import type { Lane } from "@/lib/ops/lane";
import type { LaneUsage } from "@/lib/ops/work-mode-usage";
import type { HubD1 } from "@/lib/ops/hub-admin";
import { formatDuration } from "@/lib/ops/work-mode-stats";
import { useVisiblePoll } from "@/components/ops/use-poll";
import {
  agentsView, costByDay, d1View, formatCost, formatTokens, prCounts, slotRows, tokenView, windowRows, type AgentRow, type Tone, type TokenRow,
} from "@/lib/ops/work-mode-usage-stats";
import { When, useZone } from "./display";
import { DayBars, Legend, LegendSquare, LegendTick, SlotRow, SlotSquare, TrendChart, dayLabel } from "./charts";
import { Columns, LeadPlates } from "./columns";
import { CHIP, DASH_H2, MONO, FOCUS, HINT, LINK, NOTE, NO_DATA, PLATE, ROW, TITLE_BAR } from "./dash";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { JobEta } from "./eta";
import { jobHref, repoHref } from "./shell";

const USAGE_POLL_MS = 60_000;
const TABLE = "w-full text-xs leading-4";
const CAPTION = "px-2 pb-1 text-left text-xs leading-4 text-wm-dash-muted";
const TH = "px-1.5 py-1.5 text-left text-xs leading-4 font-normal text-wm-dash-muted @lg:px-2";
const TD = `px-1.5 py-1.5 text-xs leading-4 text-wm-dash-text @lg:px-2 ${MONO}`;
const WIDE = "hidden @lg:table-cell";
const RULE = "border-b border-wm-dash-line";
const TONE: Record<Tone, string> = { green: "bg-wm-lane", amber: "bg-wm-amber", red: "bg-wm-red", plain: "bg-wm-dash-subtle" };
const PR_NOTE = "Opened comes from the jobs; merged and closed come from the GitHub webhook. A repo without the webhook keeps its PRs open on the hub, so a done job's PR counts as merged there.";

/**
 * The Work Mode usage panels for one lane (hub contract v3.18): Claude usage windows per PC, token use by role and
 * job/repo (1 or 7 days), running agents and recent runs, and PR counts. A part the hub does not serve yet shows
 * "No data yet". Refreshes from the lane's usage route.
 */
export function UsagePanels({ lane, initial, now: initialNow, error }: { lane: Lane; initial: LaneUsage | null; now: number; error?: string }) {
  const [data, setData] = React.useState(initial);
  const [now, setNow] = React.useState(initialNow);
  const enter = useEnter();

  useVisiblePoll(async () => {
    const res = await fetch(`/api/ops/console/${lane}/usage`);
    if (!res.ok) return false;
    setData((await res.json()) as LaneUsage);
    setNow(Date.now());
    return true;
  }, USAGE_POLL_MS);

  const lead = React.useContext(LeadPlates);
  const cls = (order: string) => `${order} ${enterCls(enter)}`;
  if (!data) {
    const fallback = (
      <section key="fallback" aria-label="Claude usage and agents" style={stagger(3)} className={`${PLATE} ${cls("order-5")}`}>
        <p className="px-3 py-2.5 text-[13px] leading-[18px] text-wm-amber">{error ?? "The hub is unavailable."}</p>
      </section>
    );
    return lead ? <Columns left={[...lead.left, fallback]} right={lead.right} /> : fallback;
  }
  return (
    <Columns
      left={[
        ...(lead?.left ?? []),
        <Prs key="prs" lane={lane} data={data} now={now} enter={enter} className={cls("order-8")} />,
        <Slots key="slots" lane={lane} data={data} className={cls("order-6")} />,
      ]}
      right={[
        ...(lead?.right ?? []),
        <Windows key="windows" lane={lane} windows={data.windows} now={now} className={cls("order-7")} />,
        <Agents key="agents" lane={lane} data={data} now={now} className={cls("order-9")} />,
      ]}
      after={<Tokens lane={lane} data={data} now={now} enter={enter} className={cls("order-5")} />}
    />
  );
}

/** A row of pressed/unpressed buttons choosing one of `options`. */
export function Choice<T extends string | number>({ label, options, value, onChange, word = String }: {
  label: string; options: readonly T[]; value: T; onChange: (v: T) => void; word?: (v: T) => string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 text-xs leading-4 font-medium">
      {options.map((o) => (
        // raw: a pill of a compact dash-palette choice row, joined by aria-pressed
        <button key={o} type="button" aria-pressed={value === o} onClick={() => onChange(o)}
          className={`wm-hover min-h-6 rounded-tile border px-2 ${FOCUS} ${value === o ? "border-wm-lane bg-wm-lane-dim text-wm-dash-text" : "border-wm-dash-line text-wm-dash-muted hover:bg-wm-dash-hover"}`}>
          {word(o)}
        </button>
      ))}
    </div>
  );
}

export function Panel({ title, children, extra, className = "" }: { title: string; children: React.ReactNode; extra?: React.ReactNode; className?: string }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} style={stagger(3)} className={`${PLATE} ${className}`}>
      <div className={TITLE_BAR}>
        <h2 id={id} className={DASH_H2}>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

/** The hub's D1 rows read today against the daily limit and (hub v3.91) its largest readers with their share. */
export function D1Reads({ d1, className = "" }: { d1: HubD1 | null | undefined; className?: string }) {
  const v = d1View(d1);
  const n = (x: number) => x.toLocaleString("en-US");
  return (
    <Panel title="D1 reads" className={className}>
      {!v ? <p className={NOTE}>{NO_DATA}</p> : (
        <>
          <p className={`${NOTE} ${MONO}`}>
            {n(v.rowsRead)} of {n(v.limit)} rows read today ({v.pct}%){v.paused ? "; non-essential loops paused" : ""}
          </p>
          {v.top && v.top.length > 0 ? (
            <div tabIndex={0} className={`overflow-x-auto px-1 ${FOCUS}`}>
              <table className={TABLE}>
                <caption className={CAPTION}>Largest readers today</caption>
                <thead>
                  <tr className={RULE}>
                    <th scope="col" className={TH}>Loop or route</th>
                    <th scope="col" className={`${TH} text-right`}>Rows</th>
                    <th scope="col" className={`${TH} text-right`}>Share</th>
                  </tr>
                </thead>
                <tbody>
                  {v.top.map((k) => (
                    <tr key={k.key} className={`${RULE} last:border-0`}>
                      <th scope="row" translate="no" className={`${TH} max-w-56 break-all text-wm-dash-text ${MONO}`}>{k.key}</th>
                      <td className={`${TD} text-right`}>{n(k.rowsRead)}</td>
                      <td className={`${TD} text-right`}>{k.share}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </>
      )}
    </Panel>
  );
}

/** Each PC's Claude usage windows in `lane`, or in every lane (with the lane named) when `lane` is null. */
export function Windows({ lane, windows, now, className }: { lane: Lane | null; windows: DeviceUsage[] | null; now: number; className: string }) {
  const zone = useZone();
  const rows = windows ? windowRows(windows, lane, now, zone) : [];
  return (
    <Panel title="Claude usage per PC" className={className}>
      {rows.length === 0 ? <p className={NOTE}>{NO_DATA}</p> : (
        <ul className="divide-y divide-wm-dash-line">
          {rows.map((d) => (
            <li key={`${d.deviceId}:${d.lane}`} className="grid px-3 py-1">
              <span className="flex min-h-7 flex-wrap items-center gap-x-2">
                <span translate="no" className={`text-xs leading-4 text-wm-dash-text ${MONO}`}>{d.device}</span>
                {lane === null ? <span className={`text-xs leading-4 text-wm-dash-muted ${MONO}`}>{d.lane}</span> : null}
                <span className={`text-xs leading-4 text-wm-dash-subtle ${MONO}`}>{d.source}, <When at={d.observedAt} /></span>
                {d.stale ? <span className={`${CHIP} bg-wm-amber-dim text-wm-amber`} title="No reading in the last 30 minutes">stale</span> : null}
              </span>
              {d.windows.map((w) => (
                <div key={w.key} className="grid min-h-7 content-center gap-1 py-1">
                  <span className={`flex flex-wrap items-baseline gap-x-2 text-xs leading-4 ${MONO}`}>
                    <span className="w-14 text-wm-dash-muted">{w.label}</span>
                    <span className="text-wm-dash-text">{w.pct === null ? "–" : `${Math.round(w.pct)}%`}</span>
                    {w.status ? <span className={w.status === "rejected" ? "text-wm-red" : "text-wm-dash-subtle"}>{w.status.replaceAll("_", " ")}</span> : null}
                    <span className="text-wm-dash-subtle">{w.resets ? `resets ${w.resets}` : "no reset time"}</span>
                  </span>
                  <div role="meter" aria-label={`${d.device} ${w.label} window`} aria-valuemin={0} aria-valuemax={100}
                    aria-valuenow={w.pct === null ? 0 : Math.min(100, Math.round(w.pct))}
                    aria-valuetext={w.pct === null ? "unknown" : `${Math.round(w.pct)}%`} className="h-1 overflow-hidden rounded-tile bg-wm-dash-hover">
                    <div className={`h-full rounded-tile ${TONE[w.tone]}`} style={{ width: `${w.pct === null ? 0 : Math.min(100, Math.max(0, w.pct))}%` }} />
                  </div>
                </div>
              ))}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Slots({ lane, data, className }: { lane: Lane; data: LaneUsage; className: string }) {
  const rows = data.windows || data.running ? slotRows(data.windows, data.running, lane) : [];
  const busy = rows.filter((r) => r.busy).length;
  const summary = `${busy} of ${rows.length} PCs busy`;
  const extra = rows.length ? (
    <span className="flex min-w-0 items-center gap-2">
      <SlotRow label={`Builder slots: ${summary}. ${rows.map((r) => `${r.device} ${r.busy ? "busy" : "idle"}`).join(", ")}.`}
        slots={rows.map((r) => ({ name: r.deviceId, busy: r.busy }))} />
      <span className={`text-xs leading-4 text-wm-dash-text ${MONO}`}>{summary}</span>
    </span>
  ) : null;
  return (
    <Panel title="Builder slots" extra={extra} className={className}>
      {rows.length === 0 ? <p className={NOTE}>{NO_DATA}</p> : (
        <div className="grid gap-1 px-3 pt-1 pb-3">
          <ul>
            {rows.map((r) => (
              <li key={r.deviceId} className="flex min-h-7 min-w-0 items-center gap-2 text-xs leading-4">
                <SlotSquare busy={r.busy} />
                <span translate="no" className={`min-w-0 truncate text-wm-dash-text ${MONO}`}>{r.device}</span>
                <span className={r.busy ? "text-wm-dash-text" : "text-wm-dash-subtle"}>{r.busy ? "busy" : "idle"}</span>
                {r.roles.length ? <span className="min-w-0 truncate text-wm-dash-muted">{r.roles.join(", ")}</span> : null}
              </li>
            ))}
          </ul>
          <p className={HINT}>A PC is busy while an agent runs on it. The hub reports no slot capacity.</p>
        </div>
      )}
    </Panel>
  );
}

function CostTrend({ lane, data, now, enter }: { lane: Lane; data: LaneUsage; now: number; enter: boolean }) {
  const zone = useZone();
  const days = data.recent ? costByDay(data.recent, lane, now, zone) : [];
  if (!days.length) return null;
  const today = days.at(-1)!;
  const cost = (v: number | null) => (v === null ? "–" : formatCost(v));
  const label = `Cost per day, last 30 runs, ${dayLabel(days[0].day)} to today: ${days.map((d) => `${dayLabel(d.day)} ${cost(d.cost)}`).join(", ")}; `
    + `today ${cost(today.cost)}. Tokens per day: ${days.map((d) => `${dayLabel(d.day)} ${formatTokens(d.tokens)}`).join(", ")}; today ${formatTokens(today.tokens)}.`;
  return (
    <div className="grid gap-2 px-3">
      <p className={HINT}>Cost per day, last 30 runs</p>
      <DayBars label={label} days={days.map((d) => d.day)} values={days.map((d) => d.cost ?? 0)} format={formatCost} animate={enter} />
    </div>
  );
}

function Tokens({ lane, data, now, enter, className }: { lane: Lane; data: LaneUsage; now: number; enter: boolean; className: string }) {
  const [days, setDays] = React.useState<1 | 7>(1);
  const v = tokenView(data.summaries[days], lane);
  const toggle = <Choice label="Token use window" options={[1, 7] as const} value={days} onChange={setDays} word={(d) => (d === 1 ? "1 day" : "7 days")} />;
  return (
    <Panel title="Token use" extra={toggle} className={className}>
      <div className="grid gap-3 py-3">
        <CostTrend lane={lane} data={data} now={now} enter={enter} />
        {!v || v.totals.runs === 0 ? <p className={`px-3 ${HINT}`}>{NO_DATA}</p> : (
          <>
            <p className={`px-3 text-xs leading-4 ${MONO}`}>
              <span className="font-medium text-wm-dash-text">{formatTokens(v.totals.total)}</span> tokens ·{" "}
              <span className="font-medium text-wm-dash-text">{formatCost(v.totals.cost)}</span>{" "}
              <span className="text-wm-dash-subtle">cost-equivalent, not billed · {v.totals.runs} run{v.totals.runs === 1 ? "" : "s"}</span>
            </p>
            <TokenTable caption="By role" rows={v.byRole} />
            {v.topJobs.length ? <TokenTable caption="Top jobs" rows={v.topJobs} link={(r) => jobHref(r.key)} /> : null}
            {v.topRepos.length ? <TokenTable caption="Top repos" rows={v.topRepos} link={(r) => repoHref(r.key, lane)} /> : null}
          </>
        )}
      </div>
    </Panel>
  );
}

function TokenTable({ caption, rows, link }: { caption: string; rows: TokenRow[]; link?: (r: TokenRow) => string }) {
  return (
    <div tabIndex={0} className={`overflow-x-auto px-1 ${FOCUS}`}>
      <table className={TABLE}>
        <caption className={CAPTION}>{caption}</caption>
        <thead>
          <tr className={RULE}>
            <th scope="col" className={TH}>Name</th>
            <th scope="col" className={`${TH} text-right`}>Runs</th>
            <th scope="col" className={`${TH} text-right`}>Input</th>
            <th scope="col" className={`${TH} text-right`}>Output</th>
            <th scope="col" className={`${TH} ${WIDE} text-right`}>Cache read</th>
            <th scope="col" className={`${TH} ${WIDE} text-right`}>Cache write</th>
            <th scope="col" className={`${TH} text-right`} title="cost-equivalent, not billed">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className={`${RULE} last:border-0`}>
              <th scope="row" className={`${TH} max-w-56 break-words text-wm-dash-text`}>
                {link ? <Link href={link(r)} className={LINK}>{r.label}</Link> : r.label}
                {r.sub ? <span translate="no" className={`block text-wm-dash-subtle ${MONO}`}>{r.sub}</span> : null}
              </th>
              <td className={`${TD} text-right`}>{r.runs}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.input)}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.output)}</td>
              <td className={`${TD} ${WIDE} text-right`}>{formatTokens(r.cacheRead)}</td>
              <td className={`${TD} ${WIDE} text-right`}>{formatTokens(r.cacheWrite)}</td>
              <td className={`${TD} text-right`}>{formatCost(r.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Agents({ lane, data, now, className }: { lane: Lane; data: LaneUsage; now: number; className: string }) {
  if (!data.running && !data.recent) return <Panel title="Agents" className={className}><p className={NOTE}>{NO_DATA}</p></Panel>;
  const v = agentsView(data.running ?? [], data.recent ?? [], lane, now);
  const h3 = "flex min-h-7 items-end px-3 pb-1 text-xs leading-4 font-medium text-wm-dash-muted";
  return (
    <Panel title="Agents" className={className}>
      <h3 className={h3}>Running now</h3>
      {v.running.length === 0 ? <p className={`px-3 pb-3 ${HINT}`}>No agent is running in the {lane} lane.</p> : <AgentList rows={v.running} />}
      <h3 className={`border-t border-wm-dash-line ${h3}`}>Recent runs</h3>
      {v.recent.length === 0 ? <p className={`px-3 pb-3 ${HINT}`}>{NO_DATA}</p> : <AgentList rows={v.recent} />}
    </Panel>
  );
}

function AgentList({ rows }: { rows: AgentRow[] }) {
  return (
    <ul className="divide-y divide-wm-dash-line">
      {rows.map((r) => (
        <li key={r.key} className={`flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-xs leading-4 ${MONO}`}>
          <span className={`font-wm-sans font-stretch-100% ${ROW}`}>{r.role}</span>
          {r.jobId ? (
            <Link href={jobHref(r.jobId)} className={`min-w-0 font-wm-sans text-[13px] leading-[18px] font-normal font-stretch-100% break-words text-wm-dash-text ${LINK}`}>{r.job}</Link>
          ) : <span className="text-wm-dash-subtle">no job</span>}
          <span translate="no" className="text-wm-dash-subtle">{r.device}</span>
          <span className="text-wm-dash-subtle">{r.running ? <>since <When at={r.startedAt} style="time" /></> : <When at={r.startedAt} />}, {formatDuration(r.durationMs)}</span>
          {r.running && r.jobId ? <JobEta id={r.jobId} /> : null}
          {r.running ? <span className={`${CHIP} bg-wm-green-dim text-wm-green`}>running</span>
            : r.outcome ? <span className={`${CHIP} ${r.outcome === "done" ? "bg-wm-dash-hover text-wm-dash-muted" : "bg-wm-amber-dim text-wm-amber"}`}>{r.outcome}</span> : null}
          {!r.running && r.tokens > 0 ? <span className="text-wm-dash-subtle">{formatTokens(r.tokens)} tokens{r.cost !== null ? ` · ${formatCost(r.cost)}` : ""}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function Prs({ lane, data, now, enter, className }: { lane: Lane; data: LaneUsage; now: number; enter: boolean; className: string }) {
  const zone = useZone();
  const c = data.prs ? prCounts(data.prs, lane, now, undefined, zone) : null;
  const days = c ? c.series.filter((d) => d.opened + d.merged + d.closed > 0).reverse() : [];
  const info = <span title={PR_NOTE} aria-label={PR_NOTE} className="cursor-help text-xs leading-4 text-wm-dash-subtle">ⓘ</span>;
  if (!c || c.repos.length === 0) return <Panel title="Pull requests" extra={info} className={className}><p className={NOTE}>{NO_DATA}</p></Panel>;
  const col = (k: "opened" | "merged" | "closed") => c.series.map((d) => d[k]);
  const label = `PRs per day, ${c.series.length} days, oldest first. Opened: ${col("opened").join(", ")}; today ${c.series.at(-1)?.opened ?? 0}. `
    + `Merged: ${col("merged").join(", ")}. Closed: ${col("closed").join(", ")}.`;
  return (
    <Panel title="Pull requests" extra={info} className={className}>
      <div className="grid gap-3 py-3">
        <div className="px-3">
          <TrendChart label={label} days={c.series.map((d) => d.day)} bars={col("opened")} ticks={col("merged")} highlightTodayBar animate={enter} />
          <ul className="flex flex-wrap items-center gap-x-4">
            <Legend mark={<LegendSquare fill="var(--wm-dash-spark)" />} word="Opened" n={c.totals.opened} />
            <Legend mark={<LegendTick fill="var(--wm-dash-muted)" />} word="Merged" n={c.totals.merged} />
            <Legend word="Closed" n={c.totals.closed} />
            <Legend word="Still open" n={c.totals.open} />
          </ul>
        </div>
        <p className={`px-3 ${HINT}`}>
          Last {c.days} days: <span className="text-wm-dash-text">{c.totals.opened} opened · {c.totals.merged} merged · {c.totals.closed} closed</span> · {c.totals.open} of them still open
          {c.inferred ? ` · ${c.inferred} counted merged from the job` : ""}
        </p>
        <div tabIndex={0} className={`overflow-x-auto px-1 ${FOCUS}`}>
          <table className={TABLE}>
            <caption className={CAPTION}>Per repo</caption>
            <thead>
              <tr className={RULE}>
                <th scope="col" className={TH}>Repo</th>
                <th scope="col" className={`${TH} text-right`}>Opened</th>
                <th scope="col" className={`${TH} text-right`}>Merged</th>
                <th scope="col" className={`${TH} text-right`}>Closed</th>
                <th scope="col" className={`${TH} text-right`}>Still open</th>
              </tr>
            </thead>
            <tbody>
              {c.repos.map((r) => (
                <tr key={r.repo} className={`${RULE} last:border-0`}>
                  <th scope="row" className={`${TD} text-left font-normal break-all`}>
                    <Link href={repoHref(r.repo, lane)} translate="no" className={`text-wm-dash-text ${LINK}`}>{r.repo}</Link>
                  </th>
                  <td className={`${TD} text-right`}>{r.opened}</td>
                  <td className={`${TD} text-right`}>{r.merged}</td>
                  <td className={`${TD} text-right`}>{r.closed}</td>
                  <td className={`${TD} text-right`}>{r.open}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {days.length ? (
          <table className="sr-only">
            <caption>Per day</caption>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col">Opened</th>
                <th scope="col">Merged</th>
                <th scope="col">Closed</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day}>
                  <th scope="row">{d.day}</th>
                  <td>{d.opened}</td>
                  <td>{d.merged}</td>
                  <td>{d.closed}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </Panel>
  );
}
