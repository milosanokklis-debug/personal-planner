"use client";

import * as React from "react";
import { BadgeCheck } from "lucide-react";
import type { JobState } from "@/lib/ops/job-state";

/** The lane's jobs the Taskmaster confirmed; WorkShell provides them to every list on the page. */
export const CheckedJobs = React.createContext<ReadonlySet<string>>(new Set());

const TEXT = "Checked by Taskmaster";

/** The Taskmaster confirmed the finished job; `compact` is the icon alone, named the same. */
export function CheckedMark({ compact }: { compact?: boolean }) {
  if (compact) return <span role="img" aria-label={TEXT} title={TEXT} className="inline-flex shrink-0 text-wm-green"><BadgeCheck aria-hidden className="size-4" /></span>;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs leading-4 text-wm-green">
      <BadgeCheck aria-hidden className="size-3.5" />
      <span>{TEXT}</span>
    </span>
  );
}

/** The mark on a list row; the state is checked here too, as the list can know of a reopening before the marks do. */
export function JobMark({ job, compact }: { job: { id: string; state: JobState }; compact?: boolean }) {
  const checked = React.useContext(CheckedJobs).has(job.id);
  return checked && job.state === "done" ? <CheckedMark compact={compact} /> : null;
}
