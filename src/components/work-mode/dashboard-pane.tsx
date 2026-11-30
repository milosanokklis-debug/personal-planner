"use client";

import * as React from "react";
import Link from "next/link";
import type { Lane } from "@/lib/ops/lane";
import type { LaneDashboard } from "@/lib/ops/work-mode-dashboard";
import { formatDuration } from "@/lib/ops/work-mode-stats";
import { StatTile } from "@/components/ops/stat-tiles";
import { StatusDot, shortDateTime, stateLabel } from "./bits";
import { jobHref, repoHref } from "./shell";

const DASHBOARD_POLL_MS = 15_000;
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
const CHIP = "rounded px-1.5 font-mono text-xs";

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

  return (
    <div className="h-full overflow-y-auto">
      <header className="flex min-h-12 items-center gap-3 border-b border-wm-border px-4">
        <h1 className="font-mono text-base font-semibold">
          <span className={lane === "personal" ? "text-wm-green" : "text-wm-blue"}>{lane}</span> dashboard
        </h1>
      </header>
      <div className="grid gap-4 p-4">
        <Stats stats={dash?.stats ?? null} error={error} />
        <div className="grid gap-4 lg:grid-cols-2">
          <NeedsYou lane={lane} jobs={dash?.needsYou ?? null} />
          <Repos lane={lane} repos={dash?.repos ?? null} />
        </div>
        {children}
      </div>
    </div>
  );
}

function Stats({ stats, error }: { stats: LaneDashboard["stats"] | null; error?: string }) {
  return (
    <section aria-label="Lane statistics" className="rounded-tile border border-wm-border-strong bg-wm-border-strong">
      {stats === null ? (
        <p className="bg-wm-card px-4 py-3 font-mono text-[13px] text-wm-amber">{error ?? "The hub is unavailable."}</p>
      ) : (
        <dl className="grid grid-cols-2 gap-px sm:grid-cols-4">
          <StatTile label="Open jobs" value={stats.open} hint={`${stats.total} in this lane`} />
          <StatTile label="Needs you" value={stats.needsYou} tone={stats.needsYou ? "amber" : "plain"} hint={stats.helpmee ? `${stats.helpmee} HELPMEE` : undefined} />
          <StatTile label="Running" value={stats.running} tone={stats.running ? "green" : "plain"} hint={`${stats.review} in review`} />
          <StatTile label="Devops" value={stats.devops} tone={stats.devops ? "amber" : "plain"} hint="open jobs with a devops flag" />
          <StatTile label="Last 7 days" className="col-span-2" value={<span className="text-lg">{stats.last7.done} done · {stats.last7.failed} failed · {stats.last7.prs} PRs</span>} />
          <StatTile label="PR pass rate" value={pct(stats.passRate.rate)} hint={stats.passRate.total ? `${stats.passRate.passed} of ${stats.passRate.total} closed PRs` : "no closed PRs yet"}
            tone={stats.passRate.rate === null ? "plain" : stats.passRate.rate >= 0.8 ? "green" : stats.passRate.rate >= 0.5 ? "amber" : "red"} />
          <StatTile label="Build time" value={formatDuration(stats.buildTimeMs)} hint="median, build start to PR (approx.)" />
        </dl>
      )}
    </section>
  );
}

const PANEL = "min-w-0 rounded border border-wm-border bg-wm-frame";
const PANEL_TITLE = "border-b border-wm-border px-4 py-2 font-mono text-xs font-semibold tracking-wider text-wm-muted uppercase";

function NeedsYou({ lane, jobs }: { lane: Lane; jobs: LaneDashboard["needsYou"] | null }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={PANEL}>
      <h2 id={id} className={PANEL_TITLE}>Needs you</h2>
      {jobs === null ? null : jobs.length === 0 ? (
        <p className="px-4 py-3 font-mono text-[13px] text-wm-subtle">Nothing needs you in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-border">
          {jobs.map((j) => (
            <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
              <span className="grid min-w-0 flex-1 basis-48 gap-1">
                <span className="flex min-w-0 items-center gap-2">
                  <StatusDot state={j.state} />
                  <span className="min-w-0 font-medium break-words">{j.title}</span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5 pl-5.5">
                  <span translate="no" className="font-mono text-xs break-all text-wm-muted">{j.repo}</span>
                  {j.reasons.map((r) => (
                    <span key={r} className={`${CHIP} ${r === "HELPMEE" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{r}</span>
                  ))}
                </span>
              </span>
              <Link href={jobHref(j.id)}
                className={`inline-flex min-h-8 items-center rounded border px-2.5 font-mono text-[13px] focus-visible:outline-2 focus-visible:outline-wm-blue ${
                  j.action === "Help" ? "border-wm-red/80 text-wm-red hover:bg-wm-red-dim" : "border-wm-border-strong text-wm-text hover:bg-wm-card-2"}`}>
                {j.action}<span className="sr-only">: {j.title}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Repos({ lane, repos }: { lane: Lane; repos: LaneDashboard["repos"] | null }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={PANEL}>
      <h2 id={id} className={PANEL_TITLE}>Repos overview</h2>
      {repos === null ? null : repos.length === 0 ? (
        <p className="px-4 py-3 font-mono text-[13px] text-wm-subtle">No active repos in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-border">
          {repos.map((r) => (
            <li key={r.repo} className="grid gap-1.5 px-4 py-3">
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <StatusDot status={r.status} />
                <Link href={repoHref(r.repo, lane)} translate="no"
                  className="min-w-0 font-mono text-[13px] break-all text-wm-text underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
                  {r.repo}
                </Link>
                <span className="font-mono text-xs text-wm-subtle">
                  {r.open} open · {r.jobs} job{r.jobs === 1 ? "" : "s"}
                  {r.lastActivity ? ` · ${shortDateTime(r.lastActivity)}` : ""}
                </span>
                {r.openQuestions > 0 ? (
                  <span className={`${CHIP} bg-wm-amber-dim text-wm-amber`}>{r.openQuestions} open question{r.openQuestions === 1 ? "" : "s"}</span>
                ) : null}
              </span>
              <ul aria-label={`Jobs of ${r.repo} by state`} className="flex flex-wrap gap-1.5 pl-5.5">
                {r.byState.map((s) => (
                  <li key={s.state} className="inline-flex items-baseline gap-1.5 rounded border border-wm-border-strong bg-wm-card px-2 py-0.5 font-mono text-xs">
                    <span className="text-wm-muted">{stateLabel(s.state)}</span>
                    <span className="font-semibold text-wm-text tabular-nums">{s.count}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
