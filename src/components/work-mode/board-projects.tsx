"use client";

import * as React from "react";
import Link from "next/link";
import { boardProjects, type Card, type Overview, type ProjectCard } from "@/lib/ops/work-mode-overview";
import { BODY, H2, MONO, shortDateTime } from "./bits";
import { JobMark } from "./checked-mark";
import { LabelChip } from "./project-label";
import { IdeaForm } from "./idea-form";
import { jobHref } from "./shell";

type DoneLink = (key: string) => Pick<React.ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate">;

/** A card per hub project and per repo: what was added lately, how much runs, how many ideas wait. */
export function BoardProjects({ ov, cards, chosen, repos, doneLink }: { ov: Overview; /** The jobs of the chosen project or repo. */ cards: Card[]; chosen: string | null; repos: string[] | null; doneLink: DoneLink }) {
  const tiles = boardProjects({ ...ov, cards }).filter((p) => chosen === null || p.key === chosen || cards.some((c) => c.group === p.key));
  if (tiles.length === 0) return <p className="px-4 py-5 text-[13px] text-wm-subtle md:px-6">No projects or repos with jobs for this choice.</p>;
  return (
    <div className="grid gap-3 px-4 py-4 md:grid-cols-2 md:px-6 xl:grid-cols-3">
      {tiles.map((p) => (
        <ProjectTile key={p.key} card={p} doneLink={doneLink}>
          {p.kind === "repo" ? <IdeaForm lane={ov.lane} repos={repos} repo={p.key} /> : null}
        </ProjectTile>
      ))}
    </div>
  );
}

function ProjectTile({ card: p, doneLink, children }: { card: ProjectCard; doneLink: DoneLink; children: React.ReactNode }) {
  const counts = [[p.done, "done"], [p.inProgress, "in progress"], [p.ideas, p.ideas === 1 ? "idea" : "ideas"]] as const;
  return (
    <article aria-label={p.title} className="grid min-w-0 content-start gap-3 rounded-tile border border-wm-border bg-wm-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`min-w-0 break-words ${H2}`}>
          <Link {...doneLink(p.key)} className="hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{p.title}</Link>
        </h2>
        <LabelChip label={p.label} />
      </div>
      <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-xs leading-4 text-wm-muted tabular-nums ${MONO}`}>
        {counts.map(([n, name]) => <li key={name}>{n} {name}</li>)}
      </ul>
      {p.latest.length ? (
        <ul aria-label={`Latest additions to ${p.title}`} className="grid gap-1.5">
          {p.latest.map((c) => (
            <li key={c.id} className="flex items-baseline justify-between gap-3">
              <Link href={jobHref(c.id)} className={`min-w-0 break-words hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue ${BODY}`}>{c.title}</Link>
              <span className="flex shrink-0 items-center gap-1.5">
                <JobMark job={c} compact />
                {c.closedAt ? <time dateTime={c.closedAt} className={`text-xs leading-4 text-wm-subtle ${MONO}`}>{shortDateTime(c.closedAt)}</time> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="text-[13px] text-wm-subtle">Nothing finished in this period.</p>}
      {children}
    </article>
  );
}
