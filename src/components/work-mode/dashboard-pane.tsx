"use client";

import * as React from "react";
import Link from "next/link";
import type { JobState } from "@/lib/ops/job-state";
import type { Lane } from "@/lib/ops/lane";
import type { DashboardDay, LaneDashboard } from "@/lib/ops/work-mode-dashboard";
import { JOB_STATE_ORDER, NO_REPO, formatDuration } from "@/lib/ops/work-mode-stats";
import { StatTile } from "@/components/ops/stat-tiles";
import { useVisiblePoll } from "@/components/ops/use-poll";
import { STATE_STATUS, StatusDot, stateLabel } from "./bits";
import { When } from "./display";
import { HubFailure } from "./controls";
import { Legend, LegendLine, LegendSquare, Sparkline, StackedBar, TrendChart, dayLabel, type BarPart, type Tone } from "./charts";
import { Columns, LeadPlates } from "./columns";
import { CHIP, DASH_H1, DASH_H2, MONO, FOCUS, HINT, LINK, NOTE, NO_DATA, PLATE, ROW, TITLE_BAR } from "./dash";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { JobEta } from "./eta";
import { jobHref, repoHref } from "./shell";

const DASHBOARD_POLL_MS = 30_000;
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
const CAPTION = "Lines show 14 days, today last. Earlier days of open jobs, needs you, running and review are approx., from each job's current state.";

/**
 * The Work Mode home for one lane, as a ledger: KPI figures each on its 14-day line, the jobs that need the owner,
 * jobs over time and by state and the active repos with their activity, in two column stacks that `usage` (the usage
 * panels, reading `LeadPlates`) completes; then `children` (the embedded console). `health` (the feed-health card) comes first.
 * Refreshes from the lane's dashboard route.
 */
export function DashboardPane({ lane, initial, error: initialError, usage, health, children }: {
  lane: Lane; initial: LaneDashboard | null; error?: string; usage?: React.ReactNode; health?: React.ReactNode; children?: React.ReactNode;
}) {
  const [dash, setDash] = React.useState(initial);
  const [error, setError] = React.useState(initialError);

  const reload = async () => {
    const res = await fetch(`/api/ops/console/${lane}/dashboard`);
    if (!res.ok) return false;
    setDash((await res.json()) as LaneDashboard);
    setError(undefined);
    return true;
  };
  useVisiblePoll(reload, DASHBOARD_POLL_MS);

  const enter = useEnter();
  const series = dash ? (dash.series ?? []) : null;
  const left = [
    <NeedsYou key="needs" lane={lane} jobs={dash?.needsYou ?? null} className={`order-1 ${enterCls(enter)}`} />,
    <Repos key="repos" lane={lane} repos={dash?.repos ?? null} series={series ?? []} enter={enter} className={`order-4 ${enterCls(enter)}`} />,
  ];
  const right = [
    <JobsOverTime key="time" series={series} enter={enter} className={`order-2 ${enterCls(enter)}`} />,
    <JobsByState key="state" lane={lane} series={series} enter={enter} className={`order-3 ${enterCls(enter)}`} />,
  ];
  return (
    <div className="relative h-full overflow-y-auto bg-wm-dash-ground">
      <header className="flex min-h-12 items-center gap-3 border-b border-wm-dash-line bg-wm-dash-ground px-4 md:min-h-14 md:px-5">
        <h1 className={DASH_H1}>
          <span className="text-wm-lane">{lane}</span> dashboard
        </h1>
      </header>
      <div className="@container p-4 md:p-5">
        <div className="grid gap-3">
          {health ? <div className={`min-w-0 ${enterCls(enter)}`} style={stagger(0)}>{health}</div> : null}
          <Stats lane={lane} stats={dash?.stats ?? null} series={series ?? []} error={error} onRetry={() => void reload().catch(() => false)} enter={enter} />
          {usage ? <LeadPlates value={{ left, right }}>{usage}</LeadPlates> : <Columns left={left} right={right} />}
          {React.Children.count(children) ? <div className={`grid min-w-0 gap-3 ${enterCls(enter)}`} style={stagger(4)}>{children}</div> : null}
        </div>
      </div>
    </div>
  );
}

function Stats({ lane, stats, series, error, onRetry, enter }: {
  lane: Lane; stats: LaneDashboard["stats"] | null; series: DashboardDay[]; error?: string; onRetry: () => void; enter: boolean;
}) {
  const has = series.length > 0;
  const col = <K extends keyof DashboardDay>(k: K) => series.map((d) => d[k]);
  const high = (k: "running" | "review") => Math.max(0, ...series.map((d) => d[k]));
  const spark = (label: string, values: (number | null)[], o: { approx?: boolean; format?: (v: number) => string; fromMin?: boolean } = {}) =>
    has ? <Sparkline label={label} values={values} r={3} fluid animate={enter} {...o} /> : undefined;
  return (
    <section aria-label="Lane statistics" style={stagger(0)} className={enterCls(enter)}>
      {stats === null ? (
        error ? <HubFailure text={error} onRetry={onRetry} /> : <StatsSkeleton />
      ) : (
        <>
          {stats.total === 0 ? (
            <p className={`pb-2 ${HINT}`}>
              No jobs in the {lane} lane yet. Start one from <Link href={`/ops/work-mode/new?lane=${lane}`} className={LINK}>New job</Link>.
            </p>
          ) : null}
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-wm-dash border border-wm-dash-line bg-wm-dash-line @lg:grid-cols-4 @4xl:grid-cols-8">
            <StatTile variant="wm" label="Open jobs" value={stats.open} hint={`${stats.total} in this lane`} chart={spark("Open jobs", col("open"), { approx: true })} />
            <StatTile variant="wm" label="Needs you" value={stats.needsYou} hint={`${stats.helpmee} HELPMEE, ${stats.devops} devops`}
              mark={stats.needsYou > 0 ? <StatusDot status="needs_you" decorative /> : undefined} chart={spark("Needs you", col("needsYou"), { approx: true })} />
            <StatTile variant="wm" label="Running" value={stats.running} hint={`high ${high("running")} in 14 days`} chart={spark("Running", col("running"), { approx: true })} />
            <StatTile variant="wm" label="Review" value={stats.review} hint={`high ${high("review")} in 14 days`} chart={spark("Review", col("review"), { approx: true })} />
            <StatTile variant="wm" label="Done 7d" value={stats.last7.done} hint={`${stats.last7.failed} failed`} chart={spark("Done 7d", col("done7"))} />
            <StatTile variant="wm" label="PRs 7d" value={stats.last7.prs} hint={`${series.reduce((n, d) => n + d.prs, 0)} in 14 days`} chart={spark("PRs 7d", col("prs"))} />
            <StatTile variant="wm" label="PR pass rate" value={pct(stats.passRate.rate)}
              hint={stats.passRate.total ? `${stats.passRate.passed} of ${stats.passRate.total} closed PRs` : "no closed PRs yet"}
              chart={spark("PR pass rate", col("passRate"), { format: pct })} />
            <StatTile variant="wm" label="Build time" value={formatDuration(stats.buildTimeMs)} hint="median, approx." hintTitle="median, build start to PR (approx.)"
              chart={spark("Build time", col("buildTimeMs"), { format: formatDuration, fromMin: true })} />
          </dl>
          {has ? <p className={`pt-2 ${HINT}`}>{CAPTION}</p> : null}
        </>
      )}
    </section>
  );
}

function StatsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="grid grid-cols-2 gap-px overflow-hidden rounded-wm-dash border border-wm-dash-line bg-wm-dash-line @lg:grid-cols-4 @4xl:grid-cols-8">
      <span className="sr-only">Loading lane statistics…</span>
      {Array.from({ length: 8 }, (_, i) => <span key={i} aria-hidden className="h-20 bg-wm-dash-raised" />)}
    </div>
  );
}

function Plate({ title, extra, i, className, children }: { title: string; extra?: React.ReactNode; i: number; className: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} style={stagger(i)} className={`${PLATE} ${className}`}>
      <div className={TITLE_BAR}>
        <h2 id={id} className={DASH_H2}>{title}</h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function NeedsYou({ lane, jobs, className }: { lane: Lane; jobs: LaneDashboard["needsYou"] | null; className: string }) {
  return (
    <Plate title="Needs you" i={1} className={className}>
      {jobs === null ? null : jobs.length === 0 ? (
        <p className={NOTE}>Nothing needs you in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-dash-line">
          {jobs.map((j) => {
            const [first, ...rest] = j.reasons;
            return (
              <li key={j.id} className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[32px_24px] items-center gap-x-2 px-3">
                <StatusDot state={j.state} />
                <span title={j.title} className={`min-w-0 truncate ${ROW}`}>{j.title}</span>
                <Link href={jobHref(j.id)} aria-label={`${j.action}: ${j.title}`}
                  className={`wm-hover inline-flex min-h-8 shrink-0 items-center rounded-tile border px-2 text-xs leading-4 font-medium whitespace-nowrap @lg:min-h-6 ${FOCUS} ${
                    j.action === "Help" ? "border-wm-red/80 text-wm-red hover:bg-wm-dash-hover" : "border-wm-dash-line text-wm-dash-text hover:bg-wm-dash-hover"}`}>
                  {j.action}
                </Link>
                <span className={`col-span-2 col-start-2 flex min-w-0 items-center gap-2 self-start overflow-hidden text-xs leading-4 whitespace-nowrap ${MONO}`}>
                  <span translate="no" className="shrink-0 text-wm-dash-muted">{j.repo}</span>
                  {first ? <span className={`${CHIP} shrink-0 ${first === "HELPMEE" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{first}</span> : null}
                  {rest.length ? (
                    <span className="min-w-0 truncate text-wm-dash-subtle">
                      {rest.map((r, i) => <React.Fragment key={r}>{i ? ", " : null}<span>{r}</span></React.Fragment>)}
                    </span>
                  ) : null}
                </span>
                <JobEta id={j.id} state={j.state} className="col-span-2 col-start-2 pb-2" />
              </li>
            );
          })}
        </ul>
      )}
    </Plate>
  );
}

const list = (vs: number[]) => vs.join(", ");

function JobsOverTime({ series, enter, className }: { series: DashboardDay[] | null; enter: boolean; className: string }) {
  const extra = <span className={`${HINT} ${MONO}`}>14 days</span>;
  if (!series || series.length === 0) return <Plate title="Jobs over time" extra={extra} i={1} className={className}><p className={NOTE}>{NO_DATA}</p></Plate>;
  const open = series.map((d) => d.open);
  const done = series.map((d) => d.done);
  const failed = series.map((d) => d.failed);
  const sum = (vs: number[]) => vs.reduce((a, b) => a + b, 0);
  const label = `Jobs over time, ${series.length} days, oldest first. Open: ${list(open)}; today ${open.at(-1)}. Done per day: ${list(done)}. Failed per day: ${list(failed)}.`;
  return (
    <Plate title="Jobs over time" extra={extra} i={1} className={className}>
      <div className="px-3 pt-3">
        <TrendChart label={label} days={series.map((d) => d.day)} bars={done} stack={failed} line={open} dot animate={enter} />
      </div>
      <ul className="flex flex-wrap items-center gap-x-4 px-3 pb-1">
        <Legend mark={<LegendLine stroke="var(--wm-dash-muted)" />} word="Open" n={open.at(-1) ?? 0} />
        <Legend mark={<LegendSquare fill="var(--wm-dash-spark)" />} word="Done" n={sum(done)} />
        <Legend mark={<LegendSquare fill="var(--wm-red)" />} word="Failed" n={sum(failed)} />
      </ul>
      <table className="sr-only">
        <caption>Jobs per day</caption>
        <thead>
          <tr><th scope="col">Day</th><th scope="col">Open</th><th scope="col">Done</th><th scope="col">Failed</th></tr>
        </thead>
        <tbody>
          {series.map((d) => (
            <tr key={d.day}><th scope="row">{dayLabel(d.day)}</th><td>{d.open}</td><td>{d.done}</td><td>{d.failed}</td></tr>
          ))}
        </tbody>
      </table>
    </Plate>
  );
}

function stateTone(s: JobState): Tone {
  if (s === "failed" || s === "dead") return "red";
  const st = STATE_STATUS[s];
  return st === "needs_you" ? "amber" : st === "running" ? "green" : st === "review" ? "blue" : "plain";
}

function JobsByState({ lane, series, enter, className }: { lane: Lane; series: DashboardDay[] | null; enter: boolean; className: string }) {
  const today = series?.at(-1)?.byState;
  const parts: BarPart[] = today
    ? JOB_STATE_ORDER.filter((s) => today[s]).map((s) => ({ key: s, label: stateLabel(s), count: today[s]!, tone: stateTone(s) }))
    : [];
  return (
    <Plate title="Jobs by state" i={2} className={className}>
      {!today ? <p className={NOTE}>{NO_DATA}</p> : parts.length === 0 ? <p className={NOTE}>Nothing in the {lane} lane today.</p> : (
        <div className="px-3 pt-3 pb-1">
          <StackedBar label="Jobs by state, today" parts={parts} animate={enter} />
        </div>
      )}
    </Plate>
  );
}

function Repos({ lane, repos, series, enter, className }: { lane: Lane; repos: LaneDashboard["repos"] | null; series: DashboardDay[]; enter: boolean; className: string }) {
  return (
    <Plate title="Repos overview" i={2} className={className}>
      {repos === null ? null : repos.length === 0 ? (
        <p className={NOTE}>No active repos in the {lane} lane.</p>
      ) : (
        <ul className="divide-y divide-wm-dash-line">
          {repos.map((r) => (
            <li key={r.repo} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 px-3 pb-1.5 @lg:grid-cols-[auto_auto_minmax(0,1fr)_auto] @lg:pb-0">
              <span className="col-start-1 row-start-1 flex min-h-8 items-center">
                <StatusDot status={r.status} />
              </span>
              {r.repo === NO_REPO ? (
                <span className={`col-start-2 row-start-1 max-w-full min-w-0 justify-self-start truncate text-xs leading-4 text-wm-dash-text @lg:max-w-[40cqw] ${MONO}`}>{r.repo}</span>
              ) : (
                <Link href={repoHref(r.repo, lane)} translate="no" title={r.repo}
                  className={`col-start-2 row-start-1 max-w-full min-w-0 justify-self-start truncate text-xs leading-4 text-wm-dash-text @lg:max-w-[40cqw] ${LINK} ${MONO}`}>
                  {r.repo}
                </Link>
              )}
              {series.length ? (
                <span className="col-start-3 row-start-1 pl-2 @lg:col-start-4">
                  <Sparkline label={`${r.repo} activity`} values={series.map((d) => d.repos[r.repo] ?? 0)} width={64} height={14} animate={enter} />
                </span>
              ) : null}
              <div className="col-span-2 col-start-2 row-start-2 flex min-h-6 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @lg:contents">
                <span className={`text-xs leading-4 text-wm-dash-subtle @lg:col-start-3 @lg:row-start-1 @lg:min-w-0 @lg:truncate ${MONO}`}>
                  {r.open} open · {r.jobs} job{r.jobs === 1 ? "" : "s"}
                  {r.lastActivity ? <> · <When at={r.lastActivity} /></> : null}
                </span>
                {r.openQuestions > 0 || r.byState.length ? (
                  <span className={`flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-4 @lg:col-span-3 @lg:col-start-2 @lg:row-start-2 @lg:min-h-6 @lg:pb-1.5 ${MONO}`}>
                    {r.openQuestions > 0 ? (
                      <span className={`${CHIP} bg-wm-amber-dim text-wm-amber`}>{r.openQuestions} open question{r.openQuestions === 1 ? "" : "s"}</span>
                    ) : null}
                    <ul role="list" aria-label={`Jobs of ${r.repo} by state`} className="flex flex-wrap items-center gap-x-1 text-wm-dash-muted">
                      {r.byState.map((s) => (
                        <li key={s.state} className="inline-flex gap-1 whitespace-nowrap not-last:after:text-wm-dash-subtle not-last:after:content-['·']">
                          <span>{stateLabel(s.state)}</span>
                          <span>{s.count}</span>
                        </li>
                      ))}
                    </ul>
                  </span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Plate>
  );
}
