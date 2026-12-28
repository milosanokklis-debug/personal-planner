import type { Flag, FlagKind, Job, Lane } from "@ops-hub/client";
import { filterByLane } from "./lane";

export const BOARD_FILTERS: { key: FlagKind; label: string }[] = [
  { key: "helpmee", label: "HELPMEE" },
  { key: "question", label: "Question" },
  { key: "stalled", label: "Stalled" },
  { key: "devops", label: "Devops" },
];

/** Flags that are still set (the hub keeps cleared ones with cleared_at). */
export const activeFlags = (job: Pick<Job, "flags">): Flag[] => (job.flags ?? []).filter((f) => f.cleared_at === null);

/** v3.62: the owner approves the latest stored handoff from qualifying or needs_answers too, not only awaiting_approval. */
export const canApprove = (job: Pick<Job, "state" | "handoff">): boolean =>
  job.state === "awaiting_approval" || ((job.state === "qualifying" || job.state === "needs_answers") && !!job.handoff);

const hasFlag = (job: Job, kind: FlagKind) => activeFlags(job).some((f) => f.kind === kind);

/** The board list: one flag filter (or none) and the lane. With no flag filter, HELPMEE jobs come first. */
export function boardJobs(jobs: Job[], flag: FlagKind | null, lane: Lane | null): Job[] {
  const inLane = filterByLane(jobs, lane);
  if (flag) return inLane.filter((j) => hasFlag(j, flag));
  return [...inLane.filter((j) => hasFlag(j, "helpmee")), ...inLane.filter((j) => !hasFlag(j, "helpmee"))];
}

/** The page where the owner finishes the step a HELPMEE asks for (hub v3.110), or null when it has none. */
export function flagHref(job: Pick<Job, "id" | "lane">, f: Pick<Flag, "kind" | "reason" | "set_by">): string | null {
  if (f.kind !== "helpmee") return null;
  if (/^branch repair \S+: /.test(f.reason)) return `/ops/work-mode/job/${encodeURIComponent(job.id)}#branch-repair`;
  if (/^ref deletion \S+ \S+: /.test(f.reason)) return `/ops/work-mode/job/${encodeURIComponent(job.id)}#ref-deletion`;
  const name = /^connection (?!needed: )(.+?): /.exec(f.reason)?.[1];
  const device = /^device:(.+)$/.exec(f.set_by)?.[1];
  return name && device ? `/ops/work-mode/connections?${new URLSearchParams({ lane: job.lane, device, name })}` : null;
}

/** Jobs that need the owner now: an active HELPMEE flag, with the owner questions still open. */
export const helpmeeJobs = (jobs: Job[]): { job: Job; flags: Flag[]; questions: NonNullable<Job["questions"]> }[] =>
  jobs.filter((j) => hasFlag(j, "helpmee")).map((job) => ({
    job,
    flags: activeFlags(job).filter((f) => f.kind === "helpmee"),
    questions: (job.questions ?? []).filter((q) => q.answer === null && q.audience === "owner"),
  }));
