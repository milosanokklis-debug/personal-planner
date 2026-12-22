"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { MAX_CLOSED, NO_REPO_KEY, PERIODS, closedGroups, groupTitle, onlyProject, type Card, type Grouping, type Overview, type Period } from "@/lib/ops/work-mode-overview";
import { BODY, H1, H2, LABEL, MONO, shortDateTime } from "./bits";
import { StatusChip, WmButton, WmSelect } from "./controls";
import { ShowClosedToggle } from "./projects-pane";
import { jobHref } from "./shell";

const PATH = "/ops/work-mode/board";

/** One lane's work: the view, project and grouping change in the browser; the period and routine jobs need a new hub read. */
export function BoardPane({ overview: ov, period, routine }: { overview: Overview; period: Period; routine: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const project = params.get("project");
  const group: Grouping = params.get("group") === "month" ? "month" : "week";
  const cards = onlyProject(ov.cards, project);

  const href = (patch: Record<string, string | null>) => {
    const q = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) q.set(k, v); else q.delete(k);
    return `${PATH}?${q}`;
  };
  const show = (patch: Record<string, string | null>) => window.history.pushState(null, "", href(patch));
  const load = (patch: Record<string, string | null>) => startTransition(() => router.push(href(patch)));

  return (
    <section aria-labelledby="board-title" aria-busy={pending || undefined} className="h-full overflow-y-auto">
      <header className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center gap-x-3 border-b border-wm-border bg-wm-panel px-4 md:min-h-14 md:px-6">
        <h1 id="board-title" className={H1}>Board</h1>
        <span className={`text-sm leading-4 text-wm-subtle ${MONO}`}>{ov.lane}</span>
        <WmButton busy={pending} onClick={() => startTransition(() => router.refresh())} className="ml-auto">Refresh</WmButton>
      </header>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 border-b border-wm-border px-4 py-3 md:px-6">
        <Choice label="Project or repo" value={project ?? ""} onChange={(v) => show({ project: v })}>
          <option value="">All</option>
          <ProjectOptions ov={ov} chosen={project} />
        </Choice>
        <Choice label="Period" value={period} onChange={(v) => load({ period: v })}>
          {PERIODS.map((p) => <option key={p.key} value={p.key}>{p.title}</option>)}
        </Choice>
        <Choice label="Group by" value={group} onChange={(v) => show({ group: v })}>
          <option value="week">Week</option>
          <option value="month">Month</option>
        </Choice>
        <ShowClosedToggle label="Show routine and cancelled jobs" checked={routine} onChange={(on) => load({ routine: on ? "1" : null })} />
      </div>
      {ov.capped ? <p role="status" className="px-4 pt-3 text-[13px] text-wm-amber md:px-6">Showing the newest {MAX_CLOSED} finished jobs. Older ones are left out.</p> : null}
      <DoneView ov={ov} cards={cards} by={group} />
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
  const groups = closedGroups(ov, cards, by);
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
      <span className={`flex min-w-0 flex-wrap items-center gap-x-3 text-xs leading-4 text-wm-subtle md:ml-auto ${MONO}`}>
        <Repos card={c} />
        <PrLinks card={c} />
        {c.closedAt ? <time dateTime={c.closedAt}>{shortDateTime(c.closedAt)}</time> : null}
      </span>
    </li>
  );
}

export function Repos({ card: c }: { card: Card }) {
  return [c.repo, ...c.relatedRepos].filter((r) => r !== null).map((r) => <span key={r} className="break-all">{r}</span>);
}

export function PrLinks({ card: c }: { card: Card }) {
  return c.prUrls.map((u) => {
    const pr = `PR${/\/pull\/(\d+)/.exec(u)?.[1].replace(/^/, " #") ?? ""}`;
    return <a key={u} href={u} target="_blank" rel="noreferrer" aria-label={`${pr} of ${c.title}`} className="text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{pr}</a>;
  });
}
