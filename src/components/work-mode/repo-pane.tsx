"use client";

import Link from "next/link";
import type { Lane } from "@/lib/ops/lane";
import type { BoardRepo } from "@/lib/ops/work-mode-board";
import { StatusDot, shortDateTime, stateLabel } from "./bits";
import { jobHref } from "./shell";


/** One repo of the lane: its jobs with state, flags, open questions and last progress. */
export function RepoPane({ lane, repo }: { lane: Lane; repo: BoardRepo }) {
  return (
    <section aria-labelledby="repo-title" className="h-full scroll-pt-14 overflow-y-auto">
      <header className="sticky top-0 z-10 flex h-11 items-center gap-3 border-b border-wm-border bg-wm-panel px-4">
        <StatusDot status={repo.status} />
        <h1 id="repo-title" translate="no" className="truncate font-mono text-xs font-semibold">{repo.repo}</h1>
        <span className="font-mono text-[11px] text-wm-subtle">{lane} · {repo.jobs.length} job{repo.jobs.length === 1 ? "" : "s"}</span>
      </header>
      {repo.jobs.length === 0 ? <p className="px-4 py-3 font-mono text-xs text-wm-subtle">No jobs in this repo yet.</p> : null}
      <ul className="divide-y divide-wm-border">
        {repo.jobs.map((j) => (
          <li key={j.id}>
            <Link href={jobHref(j.id)} className="grid gap-1 px-4 py-2.5 hover:bg-wm-card focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <StatusDot state={j.state} />
                <span className="min-w-0 font-medium break-words">{j.title}</span>
                <span className="font-mono text-[11px] text-wm-subtle">{stateLabel(j.state)}</span>
                {j.flags.map((f) => (
                  <span key={f} className={`rounded px-1.5 font-mono text-[11px] ${f === "helpmee" ? "bg-wm-red-dim text-wm-red" : "bg-wm-amber-dim text-wm-amber"}`}>{f}</span>
                ))}
                {j.openQuestions > 0 ? <span className="font-mono text-[11px] text-wm-amber">{j.openQuestions} open question{j.openQuestions === 1 ? "" : "s"}</span> : null}
              </span>
              {j.lastProgress ? (
                <span className="min-w-0 truncate pl-4 font-mono text-[11px] text-wm-muted">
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
