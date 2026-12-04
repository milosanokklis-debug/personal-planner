"use client";

import Link from "next/link";
import type { LaneProjects, SubjobGroup } from "@/lib/ops/projects";
import { EstimateBadge } from "@/components/ops/estimate-badge";
import { etaInputFromSummary, projectEta, type EtaInput } from "@/lib/ops/project-eta";
import { PROJECT_STATUS, sectionProgress } from "@/lib/ops/projects-shape";
import { BODY, H1, MONO, StatusDot, stateLabel } from "./bits";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { NewProjectForm } from "./new-project-form";
import { jobHref, projectHref } from "./shell";
import { UsageCapField } from "./usage-cap-field";

/** The lane's projects, a New project form and the lane's usage cap. */
export function ProjectsPane({ initial: { lane, projects, cap, share, subjobs } }: { initial: LaneProjects }) {
  const enter = enterCls(useEnter());
  return (
    <section aria-labelledby="projects-title" className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 items-center gap-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="projects-title" className={H1}>Projects</h1>
        <span className={`shrink-0 text-sm leading-4 text-wm-subtle ${MONO}`}>{lane} · {projects.length} project{projects.length === 1 ? "" : "s"}</span>
      </header>
      <div style={stagger(0)} className={`border-b border-wm-border px-4 py-3 md:px-6 ${enter}`}>
        <UsageCapField lane={lane} cap={cap} share={share} />
      </div>
      {projects.length === 0 ? <p className={`px-4 py-3 text-[13px] text-wm-subtle md:px-6 ${enter}`}>No projects in this lane yet.</p> : null}
      <ul aria-label={`Projects in the ${lane} lane`} style={stagger(1)} className={`divide-y divide-wm-border border-b border-wm-border ${enter}`}>
        {projects.map((p) => {
          const { done, total } = sectionProgress(p.sections);
          return (
            <li key={p.id}>
              <Link href={projectHref(p.id)} className="wm-hover flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 hover:bg-wm-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue md:px-6">
                <StatusDot status={PROJECT_STATUS[p.state]} decorative />
                <span className={`min-w-0 font-medium break-words ${BODY}`}>{p.title}</span>
                <span className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{stateLabel(p.state)} · {p.drive}</span>
                <span className={`ml-auto text-xs leading-4 text-wm-muted tabular-nums ${MONO}`}>{done}/{total} sections done</span>
                <ProjectEta id={p.id} input={etaInputFromSummary(p)} />
              </Link>
              {subjobs[p.id]?.length ? <Subjobs title={p.title} groups={subjobs[p.id]} /> : null}
            </li>
          );
        })}
      </ul>
      <div style={stagger(2)} className={`px-4 py-6 md:px-6 ${enter}`}>
        <NewProjectForm lane={lane} />
      </div>
    </section>
  );
}

/** A project's open jobs nested under its row, by section; outside the project's link (no nested anchors). */
function Subjobs({ title, groups }: { title: string; groups: SubjobGroup[] }) {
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
