"use client";

import * as React from "react";
import Link from "next/link";
import { COLUMNS, groupTitle, type Card, type ColumnKey, type Overview } from "@/lib/ops/work-mode-overview";
import { BODY, H2, LABEL, MONO } from "./bits";
import { When } from "./display";
import { JobMark } from "./checked-mark";
import { StatusChip, WmSelect } from "./controls";
import { JobEta } from "./eta";
import { IdeaForm } from "./idea-form";
import { jobHref } from "./shell";

/** Five columns side by side on a wide screen; below that one at a time behind the Column switch. */
export function BoardColumns({ ov, cards, repos, chosenRepo }: { ov: Overview; cards: Card[]; repos: string[] | null; chosenRepo: string | null }) {
  const [chosen, setChosen] = React.useState<ColumnKey>("in_progress");
  const columns = COLUMNS.map((c) => ({ ...c, cards: cards.filter((x) => x.column === c.key) }));
  return (
    <div className="px-4 py-4 md:px-6">
      <label className="mb-3 grid max-w-60 gap-1 lg:hidden">
        <span className={LABEL}>Column</span>
        <WmSelect value={chosen} onChange={(e) => setChosen(e.target.value as ColumnKey)}>
          {columns.map((c) => <option key={c.key} value={c.key}>{c.title} ({c.cards.length})</option>)}
        </WmSelect>
      </label>
      <div className="grid gap-3 lg:grid-cols-5">
        {columns.map((c) => (
          <section key={c.key} aria-label={c.title} className={`min-w-0 ${c.key === chosen ? "" : "max-lg:hidden"}`}>
            <h2 className={`pb-2 ${H2}`}>{c.title} <span className={`text-sm font-normal text-wm-subtle ${MONO}`}>{c.cards.length}</span></h2>
            {c.key === "ideas" ? <div className="pb-2"><IdeaForm key={chosenRepo} lane={ov.lane} repos={repos} repo={chosenRepo} /></div> : null}
            {c.cards.length ? <ul className="grid gap-2">{c.cards.map((x) => <li key={x.id}><BoardCard ov={ov} card={x} /></li>)}</ul>
              : <p className="text-[13px] text-wm-subtle">No jobs here.</p>}
          </section>
        ))}
      </div>
    </div>
  );
}

function BoardCard({ ov, card: c }: { ov: Overview; card: Card }) {
  const at = c.column === "done" ? c.closedAt : c.createdAt;
  return (
    <div className="grid justify-items-start gap-1.5 rounded-tile border border-wm-border bg-wm-card p-3">
      <Link href={jobHref(c.id)} className={`min-w-0 max-w-full break-words hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue ${BODY}`}>{c.title}</Link>
      <StatusChip state={c.state} />
      <JobMark job={c} />
      <JobEta id={c.id} state={c.state} />
      <span className={`grid gap-0.5 text-xs leading-4 text-wm-subtle ${MONO}`}>
        {c.group !== c.repo ? <span className="break-words">{groupTitle(ov, c.group)}</span> : null}
        <Repos card={c} />
        <PrLinks card={c} />
        {at ? <span>{c.column === "done" ? "Closed" : "Added"} <time dateTime={at}><When at={at} /></time></span> : null}
      </span>
      {c.column === "ideas" ? <Link href={jobHref(c.id)} aria-label={`Turn into a job: ${c.title}`} className="text-[13px] leading-5 text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">Turn into a job</Link> : null}
    </div>
  );
}

export function Repos({ card: c }: { card: Card }) {
  return [c.repo, ...c.relatedRepos].filter((r) => r !== null).map((r) => <span key={r} className="break-all">{r}</span>);
}

export function PrLinks({ card: c }: { card: Card }) {
  return c.prUrls.map((u) => {
    const n = /\/pull\/(\d+)/.exec(u)?.[1];
    const pr = n ? `PR #${n}` : "PR";
    return <a key={u} href={u} target="_blank" rel="noreferrer" aria-label={`${pr} of ${c.title}`} className="text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">{pr}</a>;
  });
}
