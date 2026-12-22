import { withHub, type HubResult } from "./hub";
import type { JobState } from "./job-state";
import type { Lane } from "./lane";
import { closedPages, groupBy, isRoutine, toCard, type Card, type Overview } from "./work-mode-overview";
import { dayKey } from "./work-mode-stats";

/** One project's jobs in time order, for the Board. Client-safe apart from loadEnded, which reads the hub. */
export type EndedJobs = { cards: Card[]; /** The page cap cut the oldest jobs. */ capped: boolean };
export type Timeline = { ended: Card[]; now: Card[]; next: Card[] };

export type StatusKey = "finished" | "running" | "review" | "answer" | "approval" | "planned" | "idea" | "failed" | "cancelled";
const STATUS_OF: Partial<Record<JobState, StatusKey>> = {
  done: "finished", failed: "failed", dead: "failed", cancelled: "cancelled",
  claimed: "running", running: "running", building: "running", review: "review",
  questions: "answer", needs_answers: "answer", awaiting_approval: "approval",
};
export const statusOf = (c: Pick<Card, "state" | "column">): StatusKey => STATUS_OF[c.state] ?? (c.column === "ideas" ? "idea" : "planned");

/** Oldest first throughout; the hub and the Board both answer newest first. A job that ended after the Board was read counts as ended. */
export function buildTimeline(ov: Overview, key: string, ended: Card[]): Timeline {
  const endedIds = new Set(ended.map((c) => c.id));
  const open = ov.cards.filter((c) => c.group === key && !endedIds.has(c.id)).reverse();
  const column = (k: Card["column"]) => open.filter((c) => c.column === k);
  return { ended: [...ended].reverse(), now: [...column("in_progress"), ...column("in_review")], next: [...column("planned"), ...column("ideas")] };
}

const dayTitle = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric" });

export type Day = { key: string; title: string; cards: Card[] };
/** Ended cards by their New York day, in the order given. */
export const byDay = (ended: Card[]): Day[] =>
  [...groupBy(ended, (c) => (c.closedAt ? dayKey(c.closedAt) : "undated"))].map(([key, cards]) => ({ key, title: key === "undated" ? "Date not recorded" : dayTitle(key), cards }));

/** Every ended job of one group, newest first, at most five pages. */
export const loadEnded = (lane: Lane, group: string, routine: boolean): Promise<HubResult<EndedJobs>> =>
  withHub(async (c) => {
    const { jobs, capped } = await closedPages(c, { lane, group, failed: "1", ...(routine ? { cancelled: "1" as const } : {}) });
    return { cards: jobs.filter((j) => j.lane === lane && (routine || !isRoutine(j))).map((j) => toCard(j, "done", j.closed_at)), capped };
  });

/** For a hub without the group filter (it answers 422) or without the closed jobs route (404). */
export const OLD_HUB_TIMELINE_TEXT = "The hub needs an update before the timeline works.";
