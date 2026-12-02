"use client";

import * as React from "react";
import Link from "next/link";
import type { Lane } from "@/lib/ops/lane";
import type { LaneUsage } from "@/lib/ops/work-mode-usage";
import { formatDuration } from "@/lib/ops/work-mode-stats";
import {
  agentsView, formatCost, formatTokens, prCounts, tokenView, windowRows, type AgentRow, type Tone, type TokenRow,
} from "@/lib/ops/work-mode-usage-stats";
import { H2, MONO, shortDateTime, shortTime } from "./bits";
import { jobHref, repoHref } from "./shell";

const USAGE_POLL_MS = 60_000;
const PANEL = "min-w-0 rounded-tile border border-wm-border bg-wm-card";
const PANEL_TITLE = `px-4 ${H2}`;
const NOTE = "px-4 py-3 text-[13px] leading-5 text-wm-subtle";
const CHIP = `rounded-tile px-1.5 text-xs leading-4 ${MONO}`;
const TABLE = "w-full text-xs leading-4";
const CAPTION = "px-2 pb-1 text-left text-xs text-wm-muted";
const TH = "px-2 py-1.5 text-left font-normal text-wm-muted";
const TD = `px-2 py-1.5 text-sm leading-4 ${MONO}`;
const NO_DATA = "No data yet.";
const TONE: Record<Tone, string> = { green: "bg-wm-lane", amber: "bg-wm-amber", red: "bg-wm-red", plain: "bg-wm-subtle" };
const PR_NOTE = "Opened comes from the jobs; merged and closed come from the GitHub webhook. A repo without the webhook keeps its PRs open on the hub, so a done job's PR counts as merged there.";

/**
 * The Work Mode usage panels for one lane (hub contract v3.18): Claude usage windows per PC, token use by role and
 * job/repo (1 or 7 days), running agents and recent runs, and PR counts. A part the hub does not serve yet shows
 * "No data yet". Refreshes from the lane's usage route.
 */
export function UsagePanels({ lane, initial, now: initialNow, error }: { lane: Lane; initial: LaneUsage | null; now: number; error?: string }) {
  const [data, setData] = React.useState(initial);
  const [now, setNow] = React.useState(initialNow);

  React.useEffect(() => {
    let alive = true;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/ops/console/${lane}/usage`);
        if (res.ok && alive) {
          setData((await res.json()) as LaneUsage);
          setNow(Date.now());
        }
      } catch {
        // keep the last numbers
      }
    }, USAGE_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [lane]);

  if (!data) {
    return (
      <section aria-label="Claude usage and agents" className={PANEL}>
        <p className="px-4 py-3 text-[13px] leading-5 text-wm-amber">{error ?? "The hub is unavailable."}</p>
      </section>
    );
  }
  return (
    <div className="grid gap-4">
      <Windows lane={lane} data={data} now={now} />
      <div className="grid grid-cols-12 items-start gap-4">
        <Tokens lane={lane} data={data} className="col-span-12 lg:col-span-7" />
        <Agents lane={lane} data={data} now={now} className="col-span-12 lg:col-span-5" />
        <Prs lane={lane} data={data} now={now} className="col-span-12" />
      </div>
    </div>
  );
}

function Panel({ title, children, extra, className = "" }: { title: string; children: React.ReactNode; extra?: React.ReactNode; className?: string }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={`${PANEL} ${className}`}>
      <div className="flex min-h-10 items-center justify-between gap-2 border-b border-wm-border pr-2">
        <h2 id={id} className={PANEL_TITLE}>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Windows({ lane, data, now }: { lane: Lane; data: LaneUsage; now: number }) {
  const rows = data.windows ? windowRows(data.windows, lane, now) : [];
  return (
    <Panel title="Claude usage per PC">
      {rows.length === 0 ? <p className={NOTE}>{NO_DATA}</p> : (
        <ul className="divide-y divide-wm-border">
          {rows.map((d) => (
            <li key={d.deviceId} className="grid gap-2 px-4 py-3">
              <span className="flex flex-wrap items-center gap-2">
                <span translate="no" className={`text-sm leading-4 text-wm-text ${MONO}`}>{d.device}</span>
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{d.source} · {shortDateTime(d.observedAt)}</span>
                {d.stale ? <span className={`${CHIP} bg-wm-amber-dim text-wm-amber`} title="No reading in the last 30 minutes">stale</span> : null}
              </span>
              {d.windows.map((w) => (
                <div key={w.key} className="grid gap-1">
                  <span className={`flex flex-wrap items-baseline gap-x-2 text-xs leading-4 ${MONO}`}>
                    <span className="w-14 text-wm-muted">{w.label}</span>
                    <span className="font-semibold text-wm-text tabular-nums">{w.pct === null ? "–" : `${Math.round(w.pct)}%`}</span>
                    {w.status ? <span className={w.status === "rejected" ? "text-wm-red" : "text-wm-subtle"}>{w.status.replaceAll("_", " ")}</span> : null}
                    <span className="text-wm-subtle">{w.resets ? `resets ${w.resets}` : "no reset time"}</span>
                  </span>
                  <div role="meter" aria-label={`${d.device} ${w.label} window`} aria-valuemin={0} aria-valuemax={100}
                    aria-valuenow={w.pct === null ? undefined : Math.min(100, Math.round(w.pct))}
                    aria-valuetext={w.pct === null ? "unknown" : `${Math.round(w.pct)}%`} className="h-1.5 overflow-hidden rounded-tile bg-wm-card-2">
                    <div className={`h-full ${TONE[w.tone]}`} style={{ width: `${w.pct === null ? 0 : Math.min(100, Math.max(0, w.pct))}%` }} />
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

function Tokens({ lane, data, className }: { lane: Lane; data: LaneUsage; className: string }) {
  const [days, setDays] = React.useState<1 | 7>(1);
  const v = tokenView(data.summaries[days], lane);
  const toggle = (
    <div role="group" aria-label="Token use window" className="flex gap-1 text-xs font-medium">
      {([1, 7] as const).map((d) => (
        <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
          className={`wm-hover min-h-7 rounded-tile border px-2 focus-visible:outline-2 focus-visible:outline-wm-blue ${days === d ? "border-wm-lane bg-wm-lane-dim text-wm-text" : "border-wm-border-strong text-wm-muted hover:bg-wm-card-2"}`}>
          {d === 1 ? "1 day" : "7 days"}
        </button>
      ))}
    </div>
  );
  return (
    <Panel title="Token use" extra={toggle} className={className}>
      {!v || v.totals.runs === 0 ? <p className={NOTE}>{NO_DATA}</p> : (
        <div className="grid gap-3 py-3">
          <p className={`px-4 text-[13px] leading-5 ${MONO}`}>
            <span className="font-semibold text-wm-text">{formatTokens(v.totals.total)}</span> tokens ·{" "}
            <span className="font-semibold text-wm-text">{formatCost(v.totals.cost)}</span>{" "}
            <span className="text-wm-subtle">cost-equivalent, not billed · {v.totals.runs} run{v.totals.runs === 1 ? "" : "s"}</span>
          </p>
          <TokenTable caption="By role" rows={v.byRole} />
          {v.topJobs.length ? <TokenTable caption="Top jobs" rows={v.topJobs} link={(r) => jobHref(r.key)} /> : null}
          {v.topRepos.length ? <TokenTable caption="Top repos" rows={v.topRepos} link={(r) => repoHref(r.key, lane)} /> : null}
        </div>
      )}
    </Panel>
  );
}

function TokenTable({ caption, rows, link }: { caption: string; rows: TokenRow[]; link?: (r: TokenRow) => string }) {
  return (
    <div className="overflow-x-auto px-2">
      <table className={TABLE}>
        <caption className={CAPTION}>{caption}</caption>
        <thead>
          <tr className="border-b border-wm-border">
            <th scope="col" className={TH}>Name</th>
            <th scope="col" className={`${TH} text-right`}>Runs</th>
            <th scope="col" className={`${TH} text-right`}>Input</th>
            <th scope="col" className={`${TH} text-right`}>Output</th>
            <th scope="col" className={`${TH} text-right`}>Cache read</th>
            <th scope="col" className={`${TH} text-right`}>Cache write</th>
            <th scope="col" className={`${TH} text-right`} title="cost-equivalent, not billed">Cost</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-wm-border last:border-0">
              <th scope="row" className={`${TH} max-w-56 break-words text-wm-text`}>
                {link ? <Link href={link(r)} className="underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text">{r.label}</Link> : r.label}
                {r.sub ? <span translate="no" className={`block text-wm-subtle ${MONO}`}>{r.sub}</span> : null}
              </th>
              <td className={`${TD} text-right`}>{r.runs}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.input)}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.output)}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.cacheRead)}</td>
              <td className={`${TD} text-right`}>{formatTokens(r.cacheWrite)}</td>
              <td className={`${TD} text-right text-wm-text`}>{formatCost(r.cost)}</td>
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
  return (
    <Panel title="Agents" className={className}>
      <h3 className="px-4 pt-3 text-xs leading-4 font-medium text-wm-muted">Running now</h3>
      {v.running.length === 0 ? <p className={NOTE}>No agent is running in the {lane} lane.</p> : <AgentList rows={v.running} />}
      <h3 className="border-t border-wm-border px-4 pt-3 text-xs leading-4 font-medium text-wm-muted">Recent runs</h3>
      {v.recent.length === 0 ? <p className={NOTE}>{NO_DATA}</p> : <AgentList rows={v.recent} />}
    </Panel>
  );
}

function AgentList({ rows }: { rows: AgentRow[] }) {
  return (
    <ul className="divide-y divide-wm-border">
      {rows.map((r) => (
        <li key={r.key} className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 px-4 py-2 text-xs leading-4 ${MONO}`}>
          <span className="font-wm-sans text-[13px] font-medium font-stretch-100% text-wm-text">{r.role}</span>
          {r.jobId ? (
            <Link href={jobHref(r.jobId)} className="min-w-0 font-wm-sans text-[13px] font-normal font-stretch-100% break-words text-wm-blue underline decoration-wm-blue/50 underline-offset-2 hover:decoration-wm-blue">{r.job}</Link>
          ) : <span className="text-wm-subtle">no job</span>}
          <span translate="no" className="text-wm-subtle">{r.device}</span>
          <span className="text-wm-subtle">{r.running ? `since ${shortTime(r.startedAt)}` : shortDateTime(r.startedAt)} · {formatDuration(r.durationMs)}</span>
          {r.running ? <span className={`${CHIP} bg-wm-green-dim text-wm-green`}>running</span>
            : r.outcome ? <span className={`${CHIP} ${r.outcome === "done" ? "bg-wm-card-2 text-wm-muted" : "bg-wm-amber-dim text-wm-amber"}`}>{r.outcome}</span> : null}
          {!r.running && r.tokens > 0 ? <span className="text-wm-subtle">{formatTokens(r.tokens)} tokens{r.cost !== null ? ` · ${formatCost(r.cost)}` : ""}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function Prs({ lane, data, now, className }: { lane: Lane; data: LaneUsage; now: number; className: string }) {
  const c = data.prs ? prCounts(data.prs, lane, now) : null;
  const days = c ? c.series.filter((d) => d.opened + d.merged + d.closed > 0).reverse() : [];
  const info = <span title={PR_NOTE} aria-label={PR_NOTE} className="cursor-help text-xs text-wm-subtle">ⓘ</span>;
  return (
    <Panel title="Pull requests" extra={info} className={className}>
      {!c || c.repos.length === 0 ? <p className={NOTE}>{NO_DATA}</p> : (
        <div className="grid gap-3 py-3">
          <p className="px-4 text-[13px] leading-5 text-wm-subtle">
            Last {c.days} days: <span className="text-wm-text">{c.totals.opened} opened · {c.totals.merged} merged · {c.totals.closed} closed</span> · {c.totals.open} of them still open
            {c.inferred ? ` · ${c.inferred} counted merged from the job` : ""}
          </p>
          <div className="overflow-x-auto px-2">
            <table className={TABLE}>
              <caption className={CAPTION}>Per repo</caption>
              <thead>
                <tr className="border-b border-wm-border">
                  <th scope="col" className={TH}>Repo</th>
                  <th scope="col" className={`${TH} text-right`}>Opened</th>
                  <th scope="col" className={`${TH} text-right`}>Merged</th>
                  <th scope="col" className={`${TH} text-right`}>Closed</th>
                  <th scope="col" className={`${TH} text-right`}>Still open</th>
                </tr>
              </thead>
              <tbody>
                {c.repos.map((r) => (
                  <tr key={r.repo} className="border-b border-wm-border last:border-0">
                    <th scope="row" className={`${TD} text-left font-normal break-all`}>
                      <Link href={repoHref(r.repo, lane)} translate="no" className="text-wm-text underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text">{r.repo}</Link>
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
            <div className="overflow-x-auto px-2">
              <table className={TABLE}>
                <caption className={CAPTION}>Per day</caption>
                <thead>
                  <tr className="border-b border-wm-border">
                    <th scope="col" className={TH}>Day</th>
                    <th scope="col" className={`${TH} text-right`}>Opened</th>
                    <th scope="col" className={`${TH} text-right`}>Merged</th>
                    <th scope="col" className={`${TH} text-right`}>Closed</th>
                  </tr>
                </thead>
                <tbody>
                  {days.map((d) => (
                    <tr key={d.day} className="border-b border-wm-border last:border-0">
                      <th scope="row" className={`${TD} text-left font-normal text-wm-text`}>{d.day}</th>
                      <td className={`${TD} text-right`}>{d.opened}</td>
                      <td className={`${TD} text-right`}>{d.merged}</td>
                      <td className={`${TD} text-right`}>{d.closed}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
