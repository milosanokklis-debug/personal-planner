"use client";

import Link from "next/link";
import { useState } from "react";
import type { Lane } from "@/lib/ops/lane";
import type { BoardRepo } from "@/lib/ops/work-mode-board";
import { DEFAULT_FILTER, STATE_GROUPS, agentsOf, filterJobs, type JobFilter, type StateGroup } from "@/lib/ops/work-mode-filters";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { BODY, FIELD_BORDER, LABEL, MONO, StatusDot, stateLabel } from "./bits";
import { When, useZone } from "./display";
import { JobMark } from "./checked-mark";
import { WmButton, WmInput, WmSelect } from "./controls";
import { JobEta } from "./eta";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { jobHref } from "./shell";

const RANGES: [JobFilter["range"], string][] = [["any", "Any time"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["custom", "Custom"]];
const SEG = "wm-hover inline-flex min-h-8 items-center px-3 text-[13px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className={`grid gap-1 ${LABEL}`}>
      {label}
      {children}
    </label>
  );
}

function FilterBar({ filter, set, agents, shown, total, className }: { filter: JobFilter; set: (f: JobFilter) => void; agents: string[]; shown: number; total: number; className: string }) {
  const [open, setOpen] = useState(false);
  const patch = (p: Partial<JobFilter>) => set({ ...filter, ...p });
  const active = [filter.range !== "any", filter.group !== "any", filter.agent !== "any"].filter(Boolean).length;
  return (
    <div style={stagger(0)} className={`grid gap-3 border-b border-wm-border px-4 py-3 md:px-6 ${className}`}>
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Show jobs" className={`inline-flex overflow-hidden rounded-tile border ${FIELD_BORDER}`}>
          {/* raw buttons: segments of the Live/All toggle group, joined edges and aria-pressed; not standalone buttons */}
          {(["live", "all"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={filter.show === v} onClick={() => patch({ show: v })}
              className={`${SEG} ${filter.show === v ? "bg-wm-lane-dim font-semibold text-wm-lane" : "text-wm-text hover:bg-wm-card"}`}>
              {v === "live" ? "Live" : "All"}
            </button>
          ))}
        </div>
        <WmButton aria-expanded={open} aria-controls="repo-filters" onClick={() => setOpen(!open)} className="md:hidden">
          Filters{active ? ` (${active})` : ""}
        </WmButton>
        <p role="status" aria-live="polite" className="text-xs leading-4 text-wm-muted">Showing {shown} of {total} jobs</p>
      </div>
      <div id="repo-filters" className={`${open ? "flex" : "hidden"} flex-wrap items-end gap-3 md:flex`}>
        <Field label="Activity">
          <WmSelect value={filter.range} onChange={(e) => patch({ range: e.target.value as JobFilter["range"] })} className="w-auto">
            {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </WmSelect>
        </Field>
        {filter.range === "custom" ? (
          <>
            <Field label="From"><WmInput type="date" value={filter.from ?? ""} max={filter.to || undefined} onChange={(e) => patch({ from: e.target.value })} className="w-auto" /></Field>
            <Field label="To"><WmInput type="date" value={filter.to ?? ""} min={filter.from || undefined} onChange={(e) => patch({ to: e.target.value })} className="w-auto" /></Field>
          </>
        ) : null}
        <Field label="State">
          <WmSelect value={filter.group} onChange={(e) => patch({ group: e.target.value as StateGroup | "any" })} className="w-auto">
            <option value="any">Any</option>
            {(Object.keys(STATE_GROUPS) as StateGroup[]).map((g) => <option key={g} value={g}>{STATE_GROUPS[g].label}</option>)}
          </WmSelect>
        </Field>
        <Field label="Builder">
          <WmSelect value={filter.agent} onChange={(e) => patch({ agent: e.target.value })} className="w-auto">
            <option value="any">Any</option>
            {agents.map((a) => <option key={a} value={a}>{a}</option>)}
            <option value="none">None</option>
          </WmSelect>
        </Field>
      </div>
    </div>
  );
}

/** One repo of the lane: its jobs with state, flags, open questions and last progress. */
export function RepoPane({ lane, repo }: { lane: Lane; repo: BoardRepo }) {
  const zone = useZone();
  const [filter, setFilter] = useState<JobFilter>(DEFAULT_FILTER);
  const [now] = useState(() => Date.now());
  const jobs = filterJobs(repo.jobs, filter, now, zone);
  const enter = enterCls(useEnter());
  return (
    <section aria-labelledby="repo-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <StatusDot status={repo.status} />
        <h1 id="repo-title" translate="no" className="truncate font-wm-mono text-[18px] leading-6 font-medium font-stretch-[87.5%]">{repo.repo}</h1>
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{lane} · {repo.jobs.length} job{repo.jobs.length === 1 ? "" : "s"}</span>
      </header>
      {repo.jobs.length > 0 ? <FilterBar filter={filter} set={setFilter} agents={agentsOf(repo.jobs)} shown={jobs.length} total={repo.jobs.length} className={enter} /> : null}
      {repo.jobs.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No jobs in this repo yet.</p> : null}
      {repo.jobs.length > 0 && jobs.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 text-[13px] text-wm-subtle md:px-6">
          <p>No jobs match these filters.</p>
          <WmButton onClick={() => setFilter(DEFAULT_FILTER)}>Reset filters</WmButton>
          {filter.show === "live" ? <WmButton onClick={() => setFilter({ ...filter, show: "all" })}>Show all</WmButton> : null}
        </div>
      ) : null}
      <ul style={stagger(1)} className={`divide-y divide-wm-border ${enter}`}>
        {jobs.map((j) => (
          <li key={j.id}>
            <Link href={jobHref(j.id)} className="wm-hover grid min-h-14 gap-1.5 px-4 py-3 hover:bg-wm-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue md:px-6">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusDot state={j.state} />
                <span className={`min-w-0 font-medium break-words ${BODY}`}>{j.title}</span>
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(j.state)}</span>
                <JobMark job={j} />
                <EstimateBadge jobId={j.id} estimate={j.estimate} className="border border-wm-border text-wm-muted" />
                {j.flags.map((f) => (
                  <span key={f} className={`rounded-tile px-1.5 text-xs leading-4 ${MONO} ${f === "helpmee" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{f}</span>
                ))}
                {j.openQuestions > 0 ? <span className={`rounded-tile bg-wm-amber-dim px-1.5 text-xs leading-4 text-wm-amber ${MONO}`}>{j.openQuestions} open question{j.openQuestions === 1 ? "" : "s"}</span> : null}
              </span>
              <JobEta id={j.id} state={j.state} className="pl-4" />
              {j.lastProgress ? (
                <span className={`min-w-0 truncate pl-4 text-sm leading-4 text-wm-muted ${MONO}`}>
                  <span aria-hidden>⎿ </span>
                  {j.lastProgress.step != null && j.lastProgress.of != null ? `[${j.lastProgress.step}/${j.lastProgress.of}] ` : ""}
                  {j.lastProgress.text} <span className="text-wm-subtle">· <When at={j.lastProgress.at} /></span>
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
