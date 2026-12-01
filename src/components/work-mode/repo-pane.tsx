"use client";

import Link from "next/link";
import { useState } from "react";
import type { Lane } from "@/lib/ops/lane";
import type { BoardRepo } from "@/lib/ops/work-mode-board";
import { DEFAULT_FILTER, STATE_GROUPS, agentsOf, filterJobs, type JobFilter, type StateGroup } from "@/lib/ops/work-mode-filters";
import { BUTTON, FIELD_BORDER, INPUT, StatusDot, shortDateTime, stateLabel } from "./bits";
import { jobHref } from "./shell";

const RANGES: [JobFilter["range"], string][] = [["any", "Any time"], ["24h", "Last 24 hours"], ["7d", "Last 7 days"], ["30d", "Last 30 days"], ["custom", "Custom"]];
const SEG = "inline-flex min-h-8 items-center px-3 font-mono text-[13px] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue";
const FIELD = `${INPUT} min-h-8 !w-auto`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 font-mono text-xs text-wm-muted">
      {label}
      {children}
    </label>
  );
}

function FilterBar({ filter, set, agents, shown, total }: { filter: JobFilter; set: (f: JobFilter) => void; agents: string[]; shown: number; total: number }) {
  const [open, setOpen] = useState(false);
  const patch = (p: Partial<JobFilter>) => set({ ...filter, ...p });
  const active = [filter.range !== "any", filter.group !== "any", filter.agent !== "any"].filter(Boolean).length;
  return (
    <div className="grid gap-3 border-b border-wm-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <div role="group" aria-label="Show jobs" className={`inline-flex overflow-hidden rounded border ${FIELD_BORDER}`}>
          {(["live", "all"] as const).map((v) => (
            <button key={v} type="button" aria-pressed={filter.show === v} onClick={() => patch({ show: v })}
              className={`${SEG} ${filter.show === v ? "bg-wm-text font-semibold text-wm-backdrop" : "text-wm-text hover:bg-wm-card-2"}`}>
              {v === "live" ? "Live" : "All"}
            </button>
          ))}
        </div>
        <button type="button" aria-expanded={open} aria-controls="repo-filters" onClick={() => setOpen(!open)} className={`${BUTTON} md:hidden`}>
          Filters{active ? ` (${active})` : ""}
        </button>
        <p role="status" aria-live="polite" className="font-mono text-xs text-wm-muted">Showing {shown} of {total} jobs</p>
      </div>
      <div id="repo-filters" className={`${open ? "flex" : "hidden"} flex-wrap items-end gap-3 md:flex`}>
        <Field label="Activity">
          <select value={filter.range} onChange={(e) => patch({ range: e.target.value as JobFilter["range"] })} className={FIELD}>
            {RANGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        {filter.range === "custom" ? (
          <>
            <Field label="From"><input type="date" value={filter.from ?? ""} max={filter.to || undefined} onChange={(e) => patch({ from: e.target.value })} className={FIELD} /></Field>
            <Field label="To"><input type="date" value={filter.to ?? ""} min={filter.from || undefined} onChange={(e) => patch({ to: e.target.value })} className={FIELD} /></Field>
          </>
        ) : null}
        <Field label="State">
          <select value={filter.group} onChange={(e) => patch({ group: e.target.value as StateGroup | "any" })} className={FIELD}>
            <option value="any">Any</option>
            {(Object.keys(STATE_GROUPS) as StateGroup[]).map((g) => <option key={g} value={g}>{STATE_GROUPS[g].label}</option>)}
          </select>
        </Field>
        <Field label="Builder">
          <select value={filter.agent} onChange={(e) => patch({ agent: e.target.value })} className={FIELD}>
            <option value="any">Any</option>
            {agents.map((a) => <option key={a} value={a}>{a}</option>)}
            <option value="none">None</option>
          </select>
        </Field>
      </div>
    </div>
  );
}

/** One repo of the lane: its jobs with state, flags, open questions and last progress. */
export function RepoPane({ lane, repo }: { lane: Lane; repo: BoardRepo }) {
  const [filter, setFilter] = useState<JobFilter>(DEFAULT_FILTER);
  const [now] = useState(() => Date.now());
  const jobs = filterJobs(repo.jobs, filter, now);
  return (
    <section aria-labelledby="repo-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4">
        <StatusDot status={repo.status} />
        <h1 id="repo-title" translate="no" className="truncate font-mono text-base font-semibold">{repo.repo}</h1>
        <span className="font-mono text-xs text-wm-subtle">{lane} · {repo.jobs.length} job{repo.jobs.length === 1 ? "" : "s"}</span>
      </header>
      {repo.jobs.length > 0 ? <FilterBar filter={filter} set={setFilter} agents={agentsOf(repo.jobs)} shown={jobs.length} total={repo.jobs.length} /> : null}
      {repo.jobs.length === 0 ? <p className="px-4 py-3 font-mono text-[13px] text-wm-subtle">No jobs in this repo yet.</p> : null}
      {repo.jobs.length > 0 && jobs.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 font-mono text-[13px] text-wm-subtle">
          <p>No jobs match these filters.</p>
          <button type="button" onClick={() => setFilter(DEFAULT_FILTER)} className={BUTTON}>Reset filters</button>
          {filter.show === "live" ? <button type="button" onClick={() => setFilter({ ...filter, show: "all" })} className={BUTTON}>Show all</button> : null}
        </div>
      ) : null}
      <ul className="divide-y divide-wm-border">
        {jobs.map((j) => (
          <li key={j.id}>
            <Link href={jobHref(j.id)} className="grid gap-1.5 px-4 py-3.5 hover:bg-wm-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusDot state={j.state} />
                <span className="min-w-0 font-medium break-words">{j.title}</span>
                <span className="font-mono text-xs text-wm-subtle">{stateLabel(j.state)}</span>
                {j.flags.map((f) => (
                  <span key={f} className={`rounded px-1.5 font-mono text-xs ${f === "helpmee" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{f}</span>
                ))}
                {j.openQuestions > 0 ? <span className="font-mono text-xs text-wm-amber">{j.openQuestions} open question{j.openQuestions === 1 ? "" : "s"}</span> : null}
              </span>
              {j.lastProgress ? (
                <span className="min-w-0 truncate pl-4 font-mono text-xs text-wm-muted">
                  <span aria-hidden>⎿ </span>
                  {j.lastProgress.step != null && j.lastProgress.of != null ? `[${j.lastProgress.step}/${j.lastProgress.of}] ` : ""}
                  {j.lastProgress.text} <span className="text-wm-subtle">· {shortDateTime(j.lastProgress.at)}</span>
                </span>
              ) : null}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
