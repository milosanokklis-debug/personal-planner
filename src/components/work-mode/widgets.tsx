"use client";

import * as React from "react";
import { KIND_LABEL, formatDue, safeHref } from "@/lib/ops/labels";
import type { WorkModeView } from "@/lib/ops/work-mode-shape";
import type { ActivityDay } from "@/lib/ops/work-mode-stats";
import { cn } from "@/lib/utils";
import { BarList, Donut, DotMatrix, Heatmap, LineArea, UsageBands } from "./charts-lazy";
import { CHART_COLORS as C } from "./chart-colors";
import type { DotColumn } from "./charts";
import { Card, StatusPill } from "./frame";
import { PROJECT_STATUS } from "./projects-table";
import { matches, useWorkSearch } from "./search";
import { HubUnavailable } from "./stat-cards";

type V = WorkModeView;

const STATUS_LABEL = { open: "Open", in_progress: "In progress", done: "Done", dropped: "Dropped" } as const;

function Toggle({ on, color, label, onClick }: { on: boolean; color: string; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick}
      className="inline-flex h-8 items-center gap-2 rounded-tile border border-wm-border bg-wm-card-2/60 px-2.5 text-sm text-wm-text transition-colors hover:border-wm-border-strong focus-visible:outline-2 focus-visible:outline-wm-blue">
      <span aria-hidden="true" className="size-3.5 rounded-[4px] border" style={{ background: on ? color : "transparent", borderColor: on ? color : "var(--wm-border-strong)" }} />
      {label}
    </button>
  );
}

function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <label className="relative inline-flex">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}
        className="h-8 appearance-none rounded-tile border border-wm-border bg-wm-card-2/60 pl-2.5 pr-7 text-sm text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      <span aria-hidden="true" className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-2xs text-wm-muted">▾</span>
    </label>
  );
}

/** Weekly columns: sums per 7 days, oldest first; a week with any unknown day is unknown. */
function toColumns(days: ActivityDay[], weekly: boolean): DotColumn[] {
  if (!weekly) return days.map((d) => ({ day: d.day, values: [d.jobs, d.tasks] }));
  const out: DotColumn[] = [];
  for (let i = days.length % 7; i < days.length; i += 7) {
    const w = days.slice(i, i + 7);
    const unknown = w.some((d) => d.total === null);
    out.push({ day: w[0].day, values: unknown ? [null, null] : [w.reduce((t, d) => t + d.jobs!, 0), w.reduce((t, d) => t + d.tasks!, 0)] });
  }
  return out;
}

const SERIES = [{ key: "jobs", label: "Jobs", color: C.blue }, { key: "tasks", label: "Tasks", color: C.sky }];

/** The reference's "Progress" card: hub activity as a dot matrix with legend toggles, range and granularity. */
export function ProgressCard({ activity, coveredUntil, failed, title = "Progress" }: { activity: V["activity"]; coveredUntil: string | null; failed?: V["failed"]["events"]; title?: string }) {
  const [hidden, setHidden] = React.useState<string[]>([]);
  const [range, setRange] = React.useState<"28" | "84">("28");
  const [grain, setGrain] = React.useState<"daily" | "weekly">("daily");
  const columns = React.useMemo(() => (activity ? toColumns(activity.slice(-Number(range)), grain === "weekly") : []), [activity, range, grain]);
  const flip = (k: string) => setHidden((h) => (h.includes(k) ? h.filter((x) => x !== k) : [...h, k]));
  return (
    <Card title={title} actions={
      <>
        {SERIES.map((s) => <Toggle key={s.key} on={!hidden.includes(s.key)} color={s.color} label={s.label} onClick={() => flip(s.key)} />)}
        <span className="w-2" aria-hidden="true" />
        <Select label="Range" value={range} onChange={setRange} options={[["28", "4 weeks"], ["84", "12 weeks"]]} />
        <Select label="Granularity" value={grain} onChange={setGrain} options={[["daily", "Daily"], ["weekly", "Weekly"]]} />
      </>
    }>
      {activity ? (
        <>
          <DotMatrix columns={columns} series={SERIES} hidden={hidden} label="Hub events per day" empty="No hub activity in this range yet." />
          {coveredUntil ? <p className="mt-2 text-2xs text-wm-subtle">Events after {formatDue(coveredUntil)} were not loaded (too many); those days show dimmed.</p> : null}
        </>
      ) : <HubUnavailable reason={failed} height={200} />}
    </Card>
  );
}

export function PrCard({ prs, failed }: { prs: V["prs"]; failed?: V["failed"]["jobs"] }) {
  return (
    <Card title="PRs opened vs closed" actions={<span className="text-2xs text-wm-subtle">from hub jobs · 30 days</span>}>
      {prs ? (
        <>
          <div className="mb-2 flex gap-4 text-sm" aria-hidden="true">
            <span className="flex items-center gap-1.5 text-wm-muted"><span className="h-0.5 w-4 bg-wm-blue" />Opened <b className="text-wm-text">{prs.opened}</b></span>
            <span className="flex items-center gap-1.5 text-wm-muted"><span className="h-0.5 w-4 border-t-2 border-dashed border-wm-green" />Closed <b className="text-wm-text">{prs.closed}</b></span>
            <span className="ml-auto text-wm-muted">Open now <b className="text-wm-text">{prs.open}</b></span>
          </div>
          <LineArea points={prs.series.map((d) => ({ day: d.day, a: d.opened, b: d.closed }))} labels={["Opened", "Closed"]} label="Pull requests opened and closed" empty="No pull requests in the last 30 days." />
        </>
      ) : <HubUnavailable reason={failed} height={180} />}
    </Card>
  );
}

export function OutcomesCard({ outcomes, failed }: { outcomes: V["outcomes"]; failed?: V["failed"]["jobs"] }) {
  return (
    <Card title="Job success rate">
      {outcomes ? (
        <Donut
          slices={[{ label: "Done", value: outcomes.done, color: C.green }, { label: "Failed", value: outcomes.failed, color: C.red }, { label: "In progress", value: outcomes.inProgress, color: C.blue }]}
          center={outcomes.successRate === null ? "–" : `${Math.round(outcomes.successRate * 100)}%`}
          sub="of finished jobs"
          label="Job outcomes"
          empty="No jobs on the hub yet."
        />
      ) : <HubUnavailable reason={failed} height={150} />}
    </Card>
  );
}

export function TasksByStatusCard({ byStatus, failed }: { byStatus: V["byStatus"]; failed?: V["failed"]["tasks"] }) {
  return (
    <Card title="Tasks by status">
      {byStatus ? (
        <BarList bars={byStatus.map((c) => ({ label: STATUS_LABEL[c.key], value: c.count, color: c.key === "done" ? C.green : c.key === "dropped" ? C.muted : C.blue }))} label="Tasks by status" empty="No hub tasks yet." />
      ) : <HubUnavailable reason={failed} height={112} />}
    </Card>
  );
}

export function TasksByKindCard({ byKind, failed }: { byKind: V["byKind"]; failed?: V["failed"]["tasks"] }) {
  return (
    <Card title="Open tasks by kind">
      {byKind ? <BarList bars={byKind.map((c) => ({ label: KIND_LABEL[c.key], value: c.count }))} label="Open tasks by kind" empty="No open tasks." /> : <HubUnavailable reason={failed} height={112} />}
    </Card>
  );
}

export function DeadlinesCard({ deadlines, now, failed }: { deadlines: V["deadlines"]; now: string; failed?: V["failed"]["tasks"] }) {
  const q = useWorkSearch();
  const list = (deadlines ?? []).filter((t) => matches(q, t.title, KIND_LABEL[t.kind]));
  const soon = Date.parse(now) + 2 * 86_400_000;
  return (
    <Card id="deadlines" title="Upcoming deadlines" actions={<span className="text-2xs text-wm-subtle">next 14 days</span>}>
      {deadlines ? (
        list.length ? (
          <ul className="flex flex-col divide-y divide-wm-border" aria-label="Upcoming deadlines">
            {list.slice(0, 8).map((t) => {
              const href = safeHref(t.url);
              return (
                <li key={t.id} className="flex items-center gap-3 py-2 text-md">
                  <span className="min-w-0 flex-1 truncate text-wm-text">
                    {href ? <a href={href} target="_blank" rel="noreferrer" className="hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{t.title}</a> : t.title}
                  </span>
                  <StatusPill tone={Date.parse(t.due_at!) <= soon ? "amber" : "blue"}>{KIND_LABEL[t.kind]}</StatusPill>
                  <span className="w-36 shrink-0 text-right text-xs tabular-nums text-wm-muted">{formatDue(t.due_at)}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="py-6 text-center text-sm text-wm-subtle">{deadlines.length ? "No deadline matches the search." : "Nothing due in the next 14 days."}</p>
      ) : <HubUnavailable reason={failed} height={112} />}
    </Card>
  );
}

export function CompletionCard({ completion, failed }: { completion: V["completion"]; failed?: V["failed"]["events"] }) {
  const total = completion?.reduce((t, d) => t + d.value, 0) ?? 0;
  return (
    <Card title="Task completion" actions={<span className="text-2xs text-wm-subtle">{total} in 30 days</span>}>
      {completion ? (
        <DotMatrix columns={completion.map((d) => ({ day: d.day, values: [d.value] }))} series={[{ key: "done", label: "Done", color: C.green }]} rows={8} height={140}
          label="Tasks completed per day" empty="No completed tasks in the last 30 days." />
      ) : <HubUnavailable reason={failed} height={140} />}
    </Card>
  );
}

export function HeatmapCard({ activity, failed }: { activity: V["activity"]; failed?: V["failed"]["events"] }) {
  return (
    <Card title="Activity heatmap" actions={<span className="text-2xs text-wm-subtle">12 weeks</span>}>
      {activity ? <Heatmap days={activity.map((d) => ({ day: d.day, total: d.total }))} label="Hub events per day, last 12 weeks" empty="No hub events in the last 12 weeks." /> : <HubUnavailable reason={failed} height={132} />}
    </Card>
  );
}

const STATE_LABEL = { ok: "OK", near_limit: "Near limit" } as const;

export function QuotaCard({ usage, failed }: { usage: V["usage"]; failed?: V["failed"]["usage"] }) {
  const since = usage.series.since;
  return (
    <Card title="Claude quota" actions={<span className="text-2xs text-wm-subtle">7 days</span>}>
      <div className="mb-3 flex flex-wrap gap-2" aria-label="Current quota state">
        {usage.current ? (
          usage.current.length ? usage.current.map((u) => (
            <StatusPill key={u.lane} tone={u.state === "ok" ? "green" : "amber"}>{`${u.lane === "work" ? "Work" : "Personal"}: ${STATE_LABEL[u.state]}`}</StatusPill>
          )) : <span className="text-sm text-wm-subtle">No quota state reported yet.</span>
        ) : <span className="text-sm text-wm-amber">Current state unavailable</span>}
      </div>
      {!usage.current && !since ? <HubUnavailable reason={failed} height={96} /> : (
        <UsageBands
          lanes={usage.series.lanes.map((l) => ({ label: l.lane === "work" ? "Work" : "Personal", segments: l.segments }))}
          from={usage.series.from}
          to={usage.series.to}
          label="Quota state over 7 days"
          empty={since ? `Collecting since ${formatDue(since)}.` : "Collecting quota history: the first sample is taken within a minute."}
        />
      )}
      <div className="mt-2 flex justify-between text-2xs text-wm-subtle" aria-hidden="true">
        <span>{usage.series.lanes.map((l) => (l.lane === "work" ? "Work" : "Personal")).join(" / ")} · <span className="text-wm-green">ok</span> · <span className="text-wm-amber">near limit</span></span>
        {since ? <span>since {formatDue(since)}</span> : null}
      </div>
    </Card>
  );
}

export function ProjectProgressCard({ projects, failed }: { projects: V["projects"]; failed?: V["failed"]["jobs"] }) {
  const q = useWorkSearch();
  const list = (projects ?? []).filter((p) => matches(q, p.repo)).slice(0, 6);
  return (
    <Card title="Per-project progress">
      {projects ? (
        list.length ? (
          <ul className="flex flex-col gap-3" aria-label="Per-project progress">
            {list.map((p) => {
              const done = p.byState.done ?? 0;
              const failedN = (p.byState.failed ?? 0) + (p.byState.dead ?? 0);
              const pct = (n: number) => `${(n / Math.max(1, p.jobs)) * 100}%`;
              return (
                <li key={p.repo} className="text-md">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-wm-text">{p.repo}</span>
                    <StatusPill tone={PROJECT_STATUS[p.status].tone}>{PROJECT_STATUS[p.status].label}</StatusPill>
                    <span className="w-24 text-right text-xs tabular-nums text-wm-muted">{p.step ? `step ${p.step.step}/${p.step.of}` : `${done}/${p.jobs} done`}</span>
                  </div>
                  <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-wm-dot-off" role="img" aria-label={`${p.repo}: ${done} done, ${failedN} failed, ${p.open} open of ${p.jobs} jobs`}>
                    <span className="bg-wm-green" style={{ width: pct(done) }} />
                    <span className="bg-wm-red" style={{ width: pct(failedN) }} />
                    <span className="bg-wm-blue" style={{ width: pct(p.open) }} />
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <p className="py-6 text-center text-sm text-wm-subtle">{projects.length ? "No project matches the search." : "No coding jobs yet."}</p>
      ) : <HubUnavailable reason={failed} height={112} />}
    </Card>
  );
}

/** A responsive grid for the chart cards. */
export function WidgetGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("grid grid-cols-1 gap-4 xl:grid-cols-2", className)}>{children}</div>;
}
