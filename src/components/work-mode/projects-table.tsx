"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ExternalLink, FolderGit2 } from "lucide-react";
import { safeHref } from "@/lib/ops/labels";
import { repoToSlug, type ProjectRow, type ProjectStatus } from "@/lib/ops/work-mode-stats";
import { cn } from "@/lib/utils";
import { StatusPill, type Tone } from "./frame";
import { matches, useWorkSearch } from "./search";

export const PROJECT_STATUS: Record<ProjectStatus, { label: string; tone: Tone }> = {
  needs_you: { label: "Needs you", tone: "amber" },
  running: { label: "Running", tone: "green" },
  review: { label: "In review", tone: "blue" },
  idle: { label: "Idle", tone: "grey" },
  done: { label: "Done", tone: "grey" },
};

export const projectHref = (repo: string) => `/ops/work-mode/work/${encodeURIComponent(repoToSlug(repo))}`;

function Progress({ p }: { p: ProjectRow }) {
  const done = p.byState.done ?? 0;
  const pct = p.step ? p.step.step / p.step.of : p.jobs ? done / p.jobs : 0;
  const label = p.step ? `step ${p.step.step}/${p.step.of}` : `${done}/${p.jobs} done`;
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-wm-dot-off sm:block" aria-hidden="true">
        <span className="block h-full rounded-full bg-wm-blue" style={{ width: `${Math.round(Math.min(1, pct) * 100)}%` }} />
      </span>
      <span className="w-20 text-right tabular-nums text-wm-text">{label}</span>
    </div>
  );
}

/**
 * Coding projects (jobs grouped by repo), styled like the reference's Attribution table. A row click or Enter opens
 * the project's thread; repos that are not owner/repo cannot have one and are not clickable.
 */
export function ProjectsTable({ rows, selected, limit }: { rows: ProjectRow[]; selected?: string | null; limit?: number }) {
  const router = useRouter();
  const q = useWorkSearch();
  const shown = React.useMemo(() => rows.filter((r) => matches(q, r.repo, PROJECT_STATUS[r.status].label)).slice(0, limit ?? rows.length), [rows, q, limit]);
  if (!rows.length) return <p className="py-8 text-center text-sm text-wm-subtle">No coding jobs on the hub yet.</p>;
  const open = (r: ProjectRow) => r.threadable && router.push(projectHref(r.repo));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-separate border-spacing-0 text-md">
        <thead>
          <tr className="font-mono text-2xs uppercase tracking-[0.12em] text-wm-subtle">
            <th scope="col" className="rounded-l-md bg-wm-card-2 px-3 py-2.5 text-left font-normal">Project</th>
            <th scope="col" className="bg-wm-card-2 px-3 py-2.5 text-left font-normal">Status</th>
            <th scope="col" className="bg-wm-card-2 px-3 py-2.5 text-right font-normal">Jobs</th>
            <th scope="col" className="bg-wm-card-2 px-3 py-2.5 text-right font-normal">Questions</th>
            <th scope="col" className="bg-wm-card-2 px-3 py-2.5 text-right font-normal">PRs</th>
            <th scope="col" className="rounded-r-md bg-wm-card-2 px-3 py-2.5 text-right font-normal">Progress</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const s = PROJECT_STATUS[r.status];
            const isSel = selected === r.repo;
            const pr = r.prs.find((p) => p.open) ?? r.prs[0];
            const href = safeHref(pr?.url);
            return (
              <tr
                key={r.repo}
                tabIndex={r.threadable ? 0 : undefined}
                aria-current={isSel ? "true" : undefined}
                aria-label={r.threadable ? `${r.repo}: open thread` : undefined}
                onClick={() => open(r)}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    open(r);
                  }
                }}
                className={cn(
                  "group transition-colors duration-150 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue",
                  r.threadable && "cursor-pointer hover:bg-wm-card-2/60",
                  isSel && "bg-wm-blue-dim/50",
                )}
              >
                <td className="border-b border-wm-border px-3 py-3">
                  <span className="flex items-center gap-3">
                    <span className="grid size-7 shrink-0 place-items-center rounded-md border border-wm-border text-wm-muted" aria-hidden="true">
                      <FolderGit2 className="size-3.5" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-wm-text">{r.repo}</span>
                      <span className="block text-2xs capitalize text-wm-subtle">{r.lane} lane</span>
                    </span>
                  </span>
                </td>
                <td className="border-b border-wm-border px-3 py-3"><StatusPill tone={s.tone}>{s.label}</StatusPill></td>
                <td className="border-b border-wm-border px-3 py-3 text-right tabular-nums text-wm-text">{r.open}<span className="text-wm-subtle">/{r.jobs}</span></td>
                <td className={cn("border-b border-wm-border px-3 py-3 text-right tabular-nums", r.openQuestions ? "font-semibold text-wm-amber" : "text-wm-subtle")}>{r.openQuestions}</td>
                <td className="border-b border-wm-border px-3 py-3 text-right">
                  {href ? (
                    <a href={href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="inline-flex items-center gap-1 tabular-nums text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">
                      {r.prs.length}
                      <ExternalLink className="size-3" aria-hidden="true" />
                      <span className="sr-only">pull requests, open the latest</span>
                    </a>
                  ) : <span className="text-wm-subtle">0</span>}
                </td>
                <td className="border-b border-wm-border px-3 py-3"><Progress p={r} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!shown.length ? <p className="py-6 text-center text-sm text-wm-subtle">No project matches the search.</p> : null}
    </div>
  );
}
