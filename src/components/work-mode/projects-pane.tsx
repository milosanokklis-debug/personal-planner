"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ProjectMode, ProjectSummary } from "@ops-hub/client";
import type { LaneProjects, SubjobGroup } from "@/lib/ops/projects";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { etaInputFromSummary, projectEta, type EtaInput } from "@/lib/ops/project-eta";
import { NO_LABEL, labelOptions, labelShown, saveLabelFilter, selectedLabels, type LabelFilter } from "@/lib/ops/project-labels";
import { waitsForReview } from "@/lib/ops/plan-approval";
import { PROJECT_STATUS, jobCounter, sectionParts } from "@/lib/ops/projects-shape";
import { isClosed } from "@/lib/ops/work-mode-stats";
import { BODY, H1, H2, MONO, STARTS, StatusDot, postJson, stateLabel } from "./bits";
import { StackedBar } from "./charts";
import { JobMark } from "./checked-mark";
import { StatusChip, WmButton } from "./controls";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { NewProjectForm } from "./new-project-form";
import { PlanApprovalLink } from "./plan-approval";
import { LabelChip, LabelPicker } from "./project-label";
import { NewWorkspaceForm } from "./new-workspace-form";
import { jobHref, projectHref } from "./shell";
import { UsageCapField } from "./usage-cap-field";

/** The lane's coding projects and its workspaces (hub v3.76), both under the owner's label filter, each with its New form, and the lane's usage cap. */
export function ProjectsPane({ initial: { lane, projects: all, cap, share, subjobs, next, running }, labels, defaultMode }: { initial: LaneProjects; labels: LabelFilter; defaultMode?: ProjectMode }) {
  const enter = enterCls(useEnter());
  const coding = all.filter((p) => p.kind !== "workspace");
  const [showClosed, setShowClosed] = React.useState(false);
  const [filter, setFilter] = React.useState(labels);
  const shown = all.filter((p) => labelShown(p.label, filter));
  const projects = shown.filter((p) => p.kind !== "workspace");
  const workspaces = shown.filter((p) => p.kind === "workspace");
  const open = projects.filter((p) => !FINISHED.includes(p.state)).sort((a, b) => OPEN_ORDER.indexOf(a.state) - OPEN_ORDER.indexOf(b.state));
  const finished = projects.filter((p) => FINISHED.includes(p.state));
  const row = (p: ProjectSummary) => (
    <li key={p.id}>
      <ProjectRow project={p} next={next[p.id]} running={running[p.id]} />
      <Subjobs title={p.title} groups={subjobs[p.id] ?? []} showClosed={showClosed} />
    </li>
  );
  return (
    <section aria-labelledby="projects-title" className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="projects-title" className={H1}>Projects</h1>
        {share?.over ? <StatusChip status="needs_you" label="Projects on hold" className="text-wm-red" /> : null}
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{lane} · {projects.length} project{projects.length === 1 ? "" : "s"}</span>
        <LabelFilterMenu options={labelOptions(all.map((p) => p.label))} filter={filter} onChange={setFilter} className="ml-auto" />
        <ShowClosedToggle checked={showClosed} onChange={setShowClosed} />
      </header>
      {coding.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No projects in this lane yet.</p>
        : projects.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No projects with the chosen labels.</p> : null}
      <ul aria-label={`Projects in the ${lane} lane`} style={stagger(0)} className={`divide-y divide-wm-border border-b border-wm-border ${enter}`}>
        {open.map(row)}
      </ul>
      {finished.length ? (
        <details style={stagger(1)} className={`border-b border-wm-border ${enter}`}>
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-[13px] leading-4 text-wm-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue md:px-6">
            Finished ({finished.length})
          </summary>
          <ul aria-label={`Finished projects in the ${lane} lane`} className="divide-y divide-wm-border border-t border-wm-border">{finished.map(row)}</ul>
        </details>
      ) : null}
      <div style={stagger(1)} className={`border-b border-wm-border px-4 py-3 md:px-6 ${enter}`}>
        <UsageCapField lane={lane} cap={cap} share={share} />
      </div>
      <div style={stagger(2)} className={`px-4 py-6 md:px-6 ${enter}`}>
        <NewProjectForm lane={lane} defaultMode={defaultMode} />
      </div>
      <section aria-labelledby="workspaces-title" style={stagger(3)} className={`border-t-4 border-wm-border ${enter}`}>
        <h2 id="workspaces-title" className={`px-4 pt-6 pb-1 md:px-6 ${H2}`}>Workspaces</h2>
        <p className="px-4 pb-3 text-[13px] text-wm-subtle md:px-6">Research, assignments and life tasks: no repo, no plan. Each opens on its console.</p>
        {all.length === coding.length ? <p className="px-4 py-3 text-[13px] text-wm-subtle md:px-6">No workspaces in this lane yet.</p> : null}
        <ul aria-label={`Workspaces in the ${lane} lane`} className="divide-y divide-wm-border border-y border-wm-border empty:hidden">
          {workspaces.map((p) => (
            <li key={p.id}>
              <div className="flex flex-wrap items-center gap-x-2 pr-4 hover:bg-wm-card md:pr-6">
                <Link href={projectHref(p.id)} className="wm-hover flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-3 pl-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue md:pl-6">
                  <StatusDot status={PROJECT_STATUS[p.state]} decorative />
                  <span className={`min-w-0 font-medium break-words ${BODY}`}>{p.title}</span>
                  <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(p.state)}</span>
                  <LabelChip label={p.label} />
                </Link>
                <LabelPicker id={p.id} title={p.title} label={p.label} />
              </div>
            </li>
          ))}
        </ul>
        <div className="px-4 py-6 md:px-6">
          <NewWorkspaceForm lane={lane} />
        </div>
      </section>
    </section>
  );
}

const FINISHED: ProjectSummary["state"][] = ["done", "archived"];
const OPEN_ORDER: ProjectSummary["state"][] = ["active", "planning", "paused"];

/** The one-click step for each open state; the project page keeps Archive behind a confirm. */
const ROW_ACTION: Partial<Record<ProjectSummary["state"], { label: string; path: string; body: unknown }>> = {
  planning: { label: "Start", path: "/start", body: {} },
  active: { label: "Pause", path: "/state", body: { state: "paused" } },
  paused: { label: "Resume", path: "/state", body: { state: "active" } },
};

/** A project's link (status, progress, next step, running jobs) with its one-click action and label picker outside it. */
function ProjectRow({ project: p, next, running }: { project: ProjectSummary; next?: string; running?: number }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const { done, total, unit } = jobCounter(p);
  const action = ROW_ACTION[p.state];
  const act = async () => {
    if (!action) return;
    setBusy(true);
    setError(null);
    const r = await postJson(`/api/ops/projects/${encodeURIComponent(p.id)}${action.path}`, action.body);
    setBusy(false);
    if (r.ok) router.refresh();
    else setError(r.error);
  };
  const small = `text-xs leading-4 text-wm-muted tabular-nums ${MONO}`;
  return (
    <div className="flex flex-wrap items-center gap-x-2 pr-4 hover:bg-wm-card md:pr-6">
      <Link href={projectHref(p.id)} className="wm-hover flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-3 pl-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue md:pl-6">
        <StatusDot status={PROJECT_STATUS[p.state]} decorative />
        <span className={`min-w-0 font-medium break-words ${BODY}`}>{p.title}</span>
        <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(p.state)}</span>
        <LabelChip label={p.label} />
        <span className={`ml-auto ${small}`}>{done}/{total} {unit} done</span>
        <ProjectEta id={p.id} input={etaInputFromSummary(p)} />
        <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-4.5">
          {p.sections.total ? <span className="w-24 shrink-0"><StackedBar label={`Sections of ${p.title}`} parts={sectionParts(p.sections)} legend={false} /></span> : null}
          {running ? <span className={small}>{running} running</span> : null}
          {next ? <span className="min-w-0 truncate text-[13px] leading-4 text-wm-muted" title={next}>Next: {next}</span> : null}
        </span>
      </Link>
      {waitsForReview(p) ? <PlanApprovalLink id={p.id} title={p.title} /> : action ? <WmButton busy={busy} aria-label={`${action.label} ${p.title}`} onClick={() => void act()}>{action.label}</WmButton> : null}
      <LabelPicker id={p.id} title={p.title} label={p.label} />
      {p.state === "planning" && !waitsForReview(p) ? <p className="w-full pb-3 pl-8.5 text-[13px] text-wm-muted md:pl-10.5">{STARTS}</p> : null}
      {error ? <p role="status" className="w-full pb-2 pl-4 text-[13px] text-wm-red md:pl-6">{error}</p> : null}
    </div>
  );
}

/** The label filter: remembered in a cookie the server reads, so the list and the sidebar render already filtered. */
function LabelFilterMenu({ options, filter, onChange, className }: { options: string[]; filter: LabelFilter; onChange: (f: LabelFilter) => void; className: string }) {
  const router = useRouter();
  const ticked = selectedLabels(filter, options);
  const toggle = (label: string, on: boolean) => {
    const next = on ? [...ticked, label] : ticked.filter((l) => l !== label);
    saveLabelFilter(next);
    onChange(next);
    router.refresh();
  };
  return (
    <details className={`relative text-[13px] leading-4 text-wm-muted ${className}`}>
      <summary className="flex min-h-11 cursor-pointer items-center rounded-tile px-1 focus-visible:outline-2 focus-visible:outline-wm-blue">
        Labels ({ticked.length}/{options.length})
      </summary>
      <div role="group" aria-label="Filter by label" className="absolute right-0 z-20 grid min-w-44 rounded-tile border border-wm-border bg-wm-panel px-3 py-1">
        {options.map((o) => <ShowClosedToggle key={o} label={o === NO_LABEL ? "No label" : o} checked={ticked.includes(o)} onChange={(on) => toggle(o, on)} />)}
      </div>
    </details>
  );
}

/** The owner's switch for done, failed, dead and cancelled jobs in a project's job lists; off on every visit. */
export function ShowClosedToggle({ checked, onChange, className = "", label = "Show closed jobs" }: { checked: boolean; onChange: (on: boolean) => void; className?: string; label?: string }) {
  return (
    <label className={`flex min-h-11 cursor-pointer items-center gap-2 text-[13px] leading-4 text-wm-muted ${className}`}>
      {/* raw: a native checkbox; WmInput is for text entry */}
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-wm-blue focus-visible:outline-2 focus-visible:outline-wm-blue" />
      {label}
    </label>
  );
}

/** A project's jobs nested under its row, by section, closed ones only when shown; outside the project's link (no nested anchors). */
function Subjobs({ title, groups: all, showClosed }: { title: string; groups: SubjobGroup[]; showClosed: boolean }) {
  const groups = all.map((g) => ({ ...g, jobs: showClosed ? g.jobs : g.jobs.filter((j) => !isClosed(j)) })).filter((g) => g.jobs.length > 0);
  if (groups.length === 0) return null;
  return (
    <ul aria-label={`Jobs of ${title}`} className="grid gap-2 pr-4 pb-3 pl-9 md:pr-6 md:pl-11">
      {groups.map((g) => (
        <li key={g.label}>
          <div role="group" aria-label={g.label} className="grid gap-0.5 border-l-2 border-wm-border pl-3">
            <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{g.label}</span>
            <ul className="grid">
              {g.jobs.map((j) => (
                <li key={j.id}>
                  <Link href={jobHref(j.id)} className="wm-hover flex min-h-9 flex-wrap items-center gap-x-2 rounded-tile px-1 py-1 hover:bg-wm-card focus-visible:outline-2 focus-visible:outline-wm-blue">
                    <StatusDot state={j.state} decorative />
                    <span className="min-w-0 text-[13px] break-words">{j.title}</span>
                    <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(j.state)}</span>
                    <JobMark job={j} compact />
                    <EstimateBadge jobId={j.id} estimate={j.estimate} className="border border-wm-border py-0.5 text-wm-muted" />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** A project's estimated time left and finish; nothing for a done or archived project. */
export function ProjectEta({ id, input }: { id: string; input: EtaInput }) {
  const eta = projectEta(input, new Date());
  if (!eta) return null;
  return (
    <span role="note" data-testid={`project-eta-${id}`} title={eta.label} aria-label={eta.label} suppressHydrationWarning className={`text-xs leading-4 text-wm-muted tabular-nums ${MONO}`}>
      {eta.text}
    </span>
  );
}
