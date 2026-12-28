import type { Board, BoardJob, BoardOverview, Priority } from "@ops-hub/client";
import { safeHref } from "./labels";
import type { Lane } from "./lane";
import { formatDuration } from "./work-mode-stats";

/** What GET /api/ops/kanban/:id answers, and the Kanban page's rules. Client-safe. */
export type KanbanData = { board: Board; boards: BoardOverview[]; /** When the older of the two was read. */ readAt: string };

export const KANBAN_COLUMNS = [
  { key: "ideas", title: "Ideas" },
  { key: "planned", title: "Planned" },
  { key: "in_progress", title: "In progress" },
  { key: "in_review", title: "In review" },
  { key: "done", title: "Done" },
  { key: "stopped", title: "Stopped" },
] as const;
export type KanbanColumn = (typeof KANBAN_COLUMNS)[number]["key"];

const COLUMN_OF: Record<BoardJob["state"], KanbanColumn> = {
  draft: "ideas",
  qualifying: "planned", needs_answers: "planned", awaiting_approval: "planned", approved: "planned", ready: "planned",
  claimed: "in_progress", questions: "in_progress", running: "in_progress", building: "in_progress",
  review: "in_review",
  done: "done",
  failed: "stopped", dead: "stopped", cancelled: "stopped",
};

/** The hub's board jobs do not carry `scheduled` yet (v3.111), so until then a scheduled draft shows under Ideas. */
const columnOf = (j: BoardJob & { scheduled?: unknown }): KanbanColumn => (j.state === "draft" && j.scheduled ? "planned" : COLUMN_OF[j.state]);

const isClosed = (j: BoardJob) => COLUMN_OF[j.state] === "done" || COLUMN_OF[j.state] === "stopped";

/** What a job waits on a person for. `owner` is false when the hub does not say the question is the owner's. */
export type Need = { text: string; owner: boolean };

/** `needs_owner.items` lists only a board's oldest 10, and `open_questions` counts BigBossSteven's too, so any other open question is named without "your". */
export function needsOf(j: BoardJob, board: BoardOverview | undefined): Need | null {
  if (j.state === "awaiting_approval") return { text: "Needs your approval", owner: true };
  if (j.flags.includes("helpmee")) return { text: "Needs your help", owner: true };
  if (board?.needs_owner.items.some((i) => i.job_id === j.id && i.kind === "question")) return { text: "Needs your answer", owner: true };
  return j.open_questions > 0 ? { text: "Open question", owner: false } : null;
}

export function timeLabel(j: BoardJob, now: number): string {
  const since = formatDuration(Math.max(0, now - Date.parse(j.state_since)));
  if (isClosed(j)) return `Closed ${since} ago`;
  return `${COLUMN_OF[j.state] === "in_progress" ? "Running" : "Waiting"} ${since}`;
}

export type KanbanCard = { id: string; title: string; column: KanbanColumn; closed: boolean; priority: Priority; need: Need | null; prUrls: string[]; job: BoardJob };

/** Open jobs most urgent then oldest first; closed ones newest first. */
export function kanbanCards({ board, boards }: KanbanData): KanbanCard[] {
  const overview = boards.find((b) => b.id === board.board.id);
  const cards = Object.values(board.jobs).flat().map((job): KanbanCard => ({
    id: job.id, title: job.title, column: columnOf(job), closed: isClosed(job), priority: job.priority, need: needsOf(job, overview), job,
    prUrls: (job.pr_urls.length ? job.pr_urls : [job.pr_url]).map(safeHref).filter((u) => u !== null),
  }));
  return cards.sort((a, b) => Number(a.closed) - Number(b.closed)
    || (a.closed ? b.job.state_since.localeCompare(a.job.state_since) : a.priority - b.priority || a.job.created_at.localeCompare(b.job.created_at)));
}

export const PRIORITIES: Priority[] = [0, 1, 2, 3];

/** The same data with one job's priority changed. */
export function withPriority(data: KanbanData, jobId: string, priority: Priority): KanbanData {
  const jobs = Object.fromEntries(Object.entries(data.board.jobs).map(([state, list]) => [state, list.map((j) => (j.id === jobId ? { ...j, priority } : j))]));
  return { ...data, board: { ...data.board, jobs } };
}

const LANES: { lane: Lane; title: string }[] = [{ lane: "personal", title: "Personal" }, { lane: "work", title: "Work" }, { lane: "hub", title: "Hub" }];

/** The boards by lane, in the hub's order; a lane without boards is left out. */
export const boardsByLane = (boards: BoardOverview[]) =>
  LANES.map((l) => ({ ...l, boards: boards.filter((b) => b.lane === l.lane) })).filter((l) => l.boards.length > 0);
