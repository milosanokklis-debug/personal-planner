"use client";

import Link from "next/link";
import type { LaneProjects } from "@/lib/ops/projects";
import { etaInputFromSummary, projectEta, type EtaInput } from "@/lib/ops/project-eta";
import { PROJECT_STATUS, sectionProgress } from "@/lib/ops/projects-shape";
import { BODY, H1, MONO, StatusDot, stateLabel } from "./bits";
import { enterCls, stagger, useEnter } from "./motion-toggle";
import { NewProjectForm } from "./new-project-form";
import { projectHref } from "./shell";
import { UsageCapField } from "./usage-cap-field";

/** The lane's projects, a New project form and the lane's usage cap. */
export function ProjectsPane({ initial: { lane, projects, cap, share } }: { initial: LaneProjects }) {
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
