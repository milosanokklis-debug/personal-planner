"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { DEFAULT_PERIOD, MAX_CLOSED, NO_REPO_KEY, PERIODS, closedGroups, groupTitle, onlyProject, type Card, type Grouping, type Overview, type Period } from "@/lib/ops/work-mode-overview";
import { BoardColumns, PrLinks, Repos } from "./board-columns";
import { BoardProjects } from "./board-projects";
import { BoardTimeline } from "./board-timeline";
import { BODY, H1, H2, LABEL, MONO } from "./bits";
import { When, useZone } from "./display";
import { JobMark } from "./checked-mark";
import { StatusChip, WmButton, WmSelect } from "./controls";
import { ShowClosedToggle } from "./projects-pane";
import { jobHref } from "./shell";

const VIEWS = [{ key: "projects", title: "Projects" }, { key: "board", title: "Board" }, { key: "done", title: "Done" }] as const;

type Patch = Record<string, string | null>;

function boardHref(search: string, patch: Patch): string {
  const q = new URLSearchParams(search);
  for (const [k, v] of Object.entries(patch)) if (v) q.set(k, v); else q.delete(k);
  return `/ops/work-mode/board?${q}`;
}

/** One lane's work: the view, project and grouping change in the browser; the period and routine jobs need a new hub read. */
export function BoardPane({ overview: ov, period, routine, repos }: { overview: Overview; period: Period; routine: boolean; /** The repos an idea can go to; null when the hub list did not load. */ repos: string[] | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [chosen, choose] = React.useOptimistic({ period, routine });
  const pane = React.useRef<HTMLElement>(null);
  const view = VIEWS.find((v) => v.key === params.get("view"))?.key ?? "projects";
  const project = params.get("project");
  const group: Grouping = params.get("group") === "month" ? "month" : "week";
  const cards = onlyProject(ov.cards, project);
  const timeline = view === "projects" ? project : null;

  /** Handlers read the address bar: the rendered params lag behind a quick second choice. */
  const show = (patch: Patch) => window.history.pushState(null, "", boardHref(window.location.search, patch));
  const load = (next: typeof chosen) => startTransition(() => {
    choose(next);
    router.push(boardHref(window.location.search, { period: next.period === DEFAULT_PERIOD ? null : next.period, routine: next.routine ? "1" : null }));
  });
  /** A real link (it opens in a new tab too) that switches in place on a plain click, without reading the hub again. */
  const viewLink = (to: Patch) => {
    const patch = { job: null, ...to };
    return {
      href: boardHref(params.toString(), patch),
      prefetch: false,
      onNavigate: (e: { preventDefault: () => void }) => {
        e.preventDefault();
        show(patch);
        if (pane.current) pane.current.scrollTop = 0;
      },
    };
  };

  return (
    <section ref={pane} aria-labelledby="board-title" aria-busy={pending || undefined} className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="board-title" className={H1}>Board</h1>
        <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{ov.lane}</span>
        <nav aria-label="Board views" className="flex">
          {VIEWS.map((v) => (
            <Link key={v.key} {...viewLink({ view: v.key })} aria-current={v.key === view ? "page" : undefined}
              className="wm-hover flex min-h-11 items-center px-2 text-[13px] leading-4 text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue aria-[current=page]:font-semibold aria-[current=page]:text-wm-text aria-[current=page]:underline aria-[current=page]:underline-offset-4">
              {v.title}
            </Link>
          ))}
        </nav>
        <WmButton busy={pending} onClick={() => startTransition(() => router.refresh())} className="ml-auto">Refresh</WmButton>
      </header>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-wm-border px-4 py-3 md:px-6">
        <Choice label="Project or repo" value={project ?? ""} onChange={(v) => show({ project: v, job: null })}>
          <option value="">All</option>
          <ProjectOptions ov={ov} chosen={project} />
        </Choice>
        {timeline ? null : (
          <Choice label="Period" value={chosen.period} onChange={(v) => load({ ...chosen, period: v as Period })}>
            {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.title}</option>)}
          </Choice>
        )}
        {view === "done" ? (
          <Choice label="Group by" value={group} onChange={(v) => show({ group: v })}>
            <option value="week">Week</option>
            <option value="month">Month</option>
          </Choice>
        ) : null}
        <ShowClosedToggle label="Show routine and cancelled jobs" checked={chosen.routine} onChange={(on) => load({ ...chosen, routine: on })} />
      </div>
      {ov.capped && !timeline ? <p role="status" className="px-4 pt-3 text-[13px] text-wm-amber md:px-6">Showing the newest {MAX_CLOSED} finished jobs. Older ones are left out.</p> : null}
      {timeline ? <BoardTimeline ov={ov} project={timeline} routine={routine} back={viewLink({ project: null })} job={params.get("job")} onJob={(job) => show({ job })} />
        : view === "projects" ? <BoardProjects ov={ov} repos={repos} timelineLink={(key) => viewLink({ view: null, project: key })} />
        : view === "board" ? <BoardColumns ov={ov} cards={cards} repos={repos} chosenRepo={project} />
        : <DoneView ov={ov} cards={cards} by={group} />}
    </section>
  );
}

function Choice({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="grid min-w-0 gap-1">
      <span className={LABEL}>{label}</span>
      <WmSelect value={value} onChange={(e) => onChange(e.target.value)} className="max-w-60">{children}</WmSelect>
    </label>
  );
}

/** The hub projects, then every repo a card touches; a choice from the URL with no cards in this period stays listed. */
function ProjectOptions({ ov, chosen }: { ov: Overview; chosen: string | null }) {
  const projects = ov.projects.filter((p) => p.shown || p.id === chosen || ov.cards.some((c) => c.group === p.id));
  const known = new Set(ov.projects.map((p) => p.id));
  const repos = new Set(ov.cards.flatMap((c) => [c.repo, ...c.relatedRepos]).filter((r) => r !== null));
  if (ov.cards.some((c) => c.group === NO_REPO_KEY)) repos.add(NO_REPO_KEY);
  if (chosen && !known.has(chosen)) repos.add(chosen);
  return (
    <>
      {projects.length ? <optgroup label="Projects">{projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</optgroup> : null}
      {repos.size ? <optgroup label="Repos">{[...repos].sort().map((r) => <option key={r} value={r}>{groupTitle(ov, r)}</option>)}</optgroup> : null}
    </>
  );
}

function DoneView({ ov, cards, by }: { ov: Overview; cards: Card[]; by: Grouping }) {
  const zone = useZone();
  const groups = closedGroups(ov, cards, by, zone);
  if (groups.length === 0) return <p className="px-4 py-5 text-[13px] text-wm-subtle md:px-6">No finished jobs for this choice.</p>;
  return groups.map((g) => (
    <section key={g.key} aria-label={g.title} className="border-b border-wm-border px-4 py-4 md:px-6">
      <h2 className={`break-words ${H2}`}>{g.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{g.count}</span></h2>
      {g.periods.map((p) => (
        <div key={p.key} className="pt-3">
          <h3 className="text-[13px] leading-5 font-medium text-wm-muted">{p.title}</h3>
          <ul className="divide-y divide-wm-border">{p.cards.map((c) => <DoneRow key={c.id} card={c} />)}</ul>
        </div>
      ))}
    </section>
  ));
}

function DoneRow({ card: c }: { card: Card }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
      <Link href={jobHref(c.id)} className={`min-w-0 break-words hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue ${BODY}`}>{c.title}</Link>
      {c.state === "cancelled" ? <StatusChip state="cancelled" /> : null}
      <JobMark job={c} />
      <span className={`flex min-w-0 flex-wrap items-center gap-x-3 text-xs leading-4 text-wm-subtle md:ml-auto ${MONO}`}>
        <Repos card={c} />
        <PrLinks card={c} />
        {c.closedAt ? <time dateTime={c.closedAt}><When at={c.closedAt} /></time> : null}
      </span>
    </li>
  );
}
