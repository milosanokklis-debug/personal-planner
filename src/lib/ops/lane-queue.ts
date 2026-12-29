import type { QueuedJob, QueueStage } from "@ops-hub/client";

/** How the Kanban page shows a lane's queue. Client-safe. */

const GROUPS: { title: string; stages: QueueStage[] }[] = [
  { title: "Waiting to build", stages: ["ready", "approved"] },
  { title: "Waiting for a Qualifier", stages: ["qualifying"] },
  { title: "Waiting audits", stages: ["audit"] },
];

/** The jobs by what they wait for, each group in the hub's order; without the empty groups. */
export const queueGroups = (jobs: QueuedJob[]) =>
  GROUPS.map(({ title, stages }) => ({ title, jobs: jobs.filter((j) => stages.includes(j.stage)) })).filter((g) => g.jobs.length > 0);

/** Why a job is where it is: a level per full day of waiting, restarted jobs first within their level, then the oldest. */
export function queueReason(j: QueuedJob): string {
  const days = j.priority - j.queue_priority;
  const rose = days > 0 ? `P${j.priority}, up to P${j.queue_priority} after ${days} ${days === 1 ? "day" : "days"}` : "";
  const restarted = j.queue_restarted ? `Restarted, goes first in P${j.queue_priority}` : "";
  return [rose, restarted].filter(Boolean).join(". ") || `Oldest first in P${j.queue_priority}`;
}
