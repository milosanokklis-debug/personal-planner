"use client";

import * as React from "react";
import Link from "next/link";
import type { Lane } from "@/lib/ops/lane";
import type { LaneDashboard } from "@/lib/ops/work-mode-dashboard";
import { formatDuration } from "@/lib/ops/work-mode-stats";
import { StatTile } from "@/components/ops/stat-tiles";
import { BODY, H1, H2, MONO, StatusDot, shortDateTime, stateLabel } from "./bits";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { jobHref, repoHref } from "./shell";

const DASHBOARD_POLL_MS = 30_000;
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
const CHIP = "rounded-tile px-1.5 font-wm-mono text-xs leading-4";

/**
 * The Work Mode home for one lane: totals, the jobs that need the owner (each with a link to act), the active repos
 * with job counts by state, and the embedded console (`children`). Refreshes from the lane's dashboard route.
 */
export function DashboardPane({ lane, initial, error: initialError, children }: { lane: Lane; initial: LaneDashboard | null; error?: string; children: React.ReactNode }) {
  const [dash, setDash] = React.useState(initial);
  const [error, setError] = React.useState(initialError);

  React.useEffect(() => {
    let alive = true;
    const t = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(`/api/ops/console/${lane}/dashboard`);
        if (res.ok && alive) {
          setDash((await res.json()) as LaneDashboard);
          setError(undefined);
        }
      } catch {
        // keep the last numbers
      }
    }, DASHBOARD_POLL_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [lane]);

  const enter = useEnter();
  // The usage panels, then the embedded console: each enters as one panel.
  const [usage, ...after] = React.Children.toArray(children);
  return (
    <div className="h-full overflow-y-auto">
      <header className="flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 className={H1}>
          <span className="text-wm-lane">{lane}</span> dashboard
        </h1>
      </header>
      <div className="grid gap-4 p-4 md:p-6">
        <Stats stats={dash?.stats ?? null} error={error} className={enterCls(enter)} />
        <div className="grid grid-cols-12 gap-4">
          <NeedsYou lane={lane} jobs={dash?.needsYou ?? null} className={enterCls(enter)} />
          <Repos lane={lane} repos={dash?.repos ?? null} className={enterCls(enter)} />
        </div>
        {usage ? <div className={`min-w-0 ${enterCls(enter)}`} style={stagger(3)}>{usage}</div> : null}
        {after.length ? <div className={`grid min-w-0 gap-4 ${enterCls(enter)}`} style={stagger(4)}>{after}</div> : null}
      </div>
    </div>
  );
}

function Stats({ stats, error, className }: { stats: LaneDashboard["stats"] | null; error?: string; className: string }) {
  return (
    <section aria-label="Lane statistics" style={stagger(0)} className={`relative rounded-tile border border-wm-border-strong bg-wm-border-strong ${className}`}>
      <span aria-hidden="true" data-wm-decor="brackets" className="wm-brackets pointer-events-none absolute -inset-[5px]" />
      {stats === null ? (
        <p className="bg-wm-card px-4 py-3 text-[13px] text-wm-amber">{error ?? "The hub is unavailable."}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-px sm:grid-cols-4">
          <StatTile variant="wm" label="Open jobs" value={stats.open} hint={`${stats.total} in this lane`} />
          <StatTile variant="wm" label="Needs you" value={stats.needsYou} tone={stats.needsYou ? "amber" : "plain"} hint={`${stats.helpmee} HELPMEE`} />
          <StatTile variant="wm" label="Running" value={stats.running} tone={stats.running ? "green" : "plain"} hint={`${stats.review} in review`} />
          <StatTile variant="wm" label="Devops" value={stats.devops} tone={stats.devops ? "amber" : "plain"} hint="open jobs with a devops flag" />
          <StatTile variant="wm" label="Last 7 days" className="col-span-2"
            value={<span className="text-[22px] leading-7">{stats.last7.done} done · {stats.last7.failed} failed · {stats.last7.prs} PRs</span>} />
          <StatTile variant="wm" label="PR pass rate" value={pct(stats.passRate.rate)} hint={stats.passRate.total ? `${stats.passRate.passed} of ${stats.passRate.total} closed PRs` : "no closed PRs yet"}
            tone={stats.passRate.rate === null ? "plain" : stats.passRate.rate >= 0.8 ? "green" : stats.passRate.rate >= 0.5 ? "amber" : "red"} />
          <StatTile variant="wm" label="Build time" value={formatDuration(stats.buildTimeMs)} hint="median, build start to PR (approx.)" />
        </dl>
      )}
    </section>
  );
}

const PANEL = "min-w-0 rounded-tile border border-wm-border bg-wm-card";
const PANEL_TITLE = `flex min-h-10 items-center border-b border-wm-border px-4 ${H2}`;
const NOTE = "px-4 py-3 text-[13px] leading-5 text-wm-subtle";

function NeedsYou({ lane, jobs, className }: { lane: Lane; jobs: LaneDashboard["needsYou"] | null; className: string }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} style={stagger(1)} className={`${PANEL} col-span-12 lg:col-span-7 ${className}`}>
      <h2 id={id} className={PANEL_TITLE}>Needs you</h2>
      {jobs === null ? null : jobs.length === 0 ? (
        <p className={NOTE}>Nothing needs you in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-border">
          {jobs.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
              <span className="grid min-w-0 flex-1 basis-48 gap-1">
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot state={j.state} />
                  <span className={`min-w-0 font-medium break-words text-wm-text ${BODY}`}>{j.title}</span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5 pl-[18px]">
                  <span translate="no" className={`text-sm leading-4 break-all text-wm-muted ${MONO}`}>{j.repo}</span>
                  {j.reasons.map((r) => (
                    <span key={r} className={`${CHIP} ${r === "HELPMEE" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{r}</span>
                  ))}
                </span>
              </span>
              <Link href={jobHref(j.id)} aria-label={`${j.action}: ${j.title}`}
                className={`wm-hover inline-flex min-h-8 items-center rounded-tile border px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:outline-wm-blue ${
                  j.action === "Help" ? "border-wm-red/80 text-wm-red hover:bg-wm-red-dim" : "border-wm-border-strong text-wm-text hover:bg-wm-card-2"}`}>
                {j.action}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Repos({ lane, repos, className }: { lane: Lane; repos: LaneDashboard["repos"] | null; className: string }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} style={stagger(2)} className={`${PANEL} col-span-12 lg:col-span-5 ${className}`}>
      <h2 id={id} className={PANEL_TITLE}>Repos overview</h2>
      {repos === null ? null : repos.length === 0 ? (
        <p className={NOTE}>No active repos in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-border">
          {repos.map((r) => (
            <li key={r.repo} className="grid gap-1.5 px-4 py-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <StatusDot status={r.status} />
                <Link href={repoHref(r.repo, lane)} translate="no"
                  className={`min-w-0 text-sm leading-4 break-all text-wm-text underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue ${MONO}`}>
                  {r.repo}
                </Link>
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>
                  {r.open} open · {r.jobs} job{r.jobs === 1 ? "" : "s"}
                  {r.lastActivity ? ` · ${shortDateTime(r.lastActivity)}` : ""}
                </span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5 pl-[18px]">
                {r.openQuestions > 0 ? (
                  <span className={`${CHIP} border border-transparent py-0.5 bg-wm-amber-dim text-wm-amber`}>{r.openQuestions} open question{r.openQuestions === 1 ? "" : "s"}</span>
                ) : null}
                <ul role="list" aria-label={`Jobs of ${r.repo} by state`} className="contents">
                  {r.byState.map((s) => (
                    <li key={s.state} className={`inline-flex items-baseline gap-1.5 rounded-tile border border-wm-border-strong bg-wm-card-2 px-2 py-0.5 text-xs leading-4 ${MONO}`}>
                      <span className="text-wm-muted">{stateLabel(s.state)}</span>
                      <span className="text-wm-text">{s.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
