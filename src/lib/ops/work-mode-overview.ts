import type { ClosedJob, ClosedJobFilter, Lane, ProjectSummary } from "@ops-hub/client";
import { mondayOf } from "@/components/streak/week";
import type { Job, JobState } from "./job-state";
import { withHub, type HubFailure, type HubResult, type PersonClient } from "./hub";
import { safeHref } from "./labels";
import { labelShown, type LabelFilter } from "./project-labels";
import { dayKey, isUpdateNotice, prUrlOf } from "./work-mode-stats";
import { DEFAULT_ZONE } from "./zone";

/** The Board page's data: one lane's open and closed jobs as cards in columns, by project, by week or month. Client-safe types. */
export const COLUMNS = [
  { key: "ideas", title: "Ideas" },
  { key: "planned", title: "Planned" },
  { key: "in_progress", title: "In progress" },
  { key: "in_review", title: "In review" },
  { key: "done", title: "Done" },
] as const;
export type ColumnKey = (typeof COLUMNS)[number]["key"];

export const PERIODS = [{ key: "30", title: "30 days" }, { key: "90", title: "90 days" }, { key: "all", title: "All time" }] as const;
export type Period = (typeof PERIODS)[number]["key"];
export const DEFAULT_PERIOD: Period = "30";
export const parsePeriod = (v: unknown): Period => PERIODS.find((p) => p.key === v)?.key ?? DEFAULT_PERIOD;

export type Card = {
  id: string;
  title: string;
  state: JobState;
  column: ColumnKey;
  /** Its hub project's id, else its repo, else NO_REPO_KEY: the one group the job counts in. */
  group: string;
  repo: string | null;
  relatedRepos: string[];
  prUrls: string[];
  createdAt: string | null;
  closedAt: string | null;
};
export type OverviewProject = { id: string; title: string; label: string | null; /** The Projects label filter shows it. */ shown: boolean };
export type Overview = { lane: Lane; cards: Card[]; projects: OverviewProject[]; /** The page cap cut the closed list. */ capped: boolean };

export const NO_REPO_KEY = "none";
export const NO_REPO_YET = "No repo yet";

/** Groups in first-seen order. */
export function groupBy<T, K extends string>(list: T[], key: (t: T) => K): Map<K, T[]> {
  const by = new Map<K, T[]>();
  for (const t of list) {
    const k = key(t);
    const have = by.get(k);
    if (have) have.push(t);
    else by.set(k, [t]);
  }
  return by;
}

const COLUMN_OF: Partial<Record<JobState, ColumnKey>> = {
  draft: "ideas",
  qualifying: "planned", needs_answers: "planned", awaiting_approval: "planned", approved: "planned", ready: "planned",
  claimed: "in_progress", questions: "in_progress", running: "in_progress", building: "in_progress",
  review: "in_review",
};

export const isRoutine = (j: { title: string; state: JobState; auditor?: string | null }) =>
  !!j.auditor || j.state === "cancelled" || isUpdateNotice(j) || j.title.startsWith("Audit cycle: ") || (j.title.startsWith("update: ") && j.title.endsWith("needs attention"));

const groupOf = (j: { project_id?: string | null; repo: string | null }) => j.project_id ?? (j.repo || NO_REPO_KEY);

export function toCard(j: Job | ClosedJob, column: ColumnKey, closedAt: string | null): Card {
  const prs = j.pr_urls?.length ? j.pr_urls : ["progress" in j ? prUrlOf(j) : j.pr_url];
  return {
    id: j.id, title: j.title, state: j.state, column, group: groupOf(j), repo: j.repo || null, relatedRepos: j.related_repos ?? [],
    prUrls: prs.map(safeHref).filter((u) => u !== null), createdAt: j.created_at ?? null, closedAt,
  };
}

/** Open cards newest first, then closed ones in the hub's order (newest first, undated last). A job that closed between the two reads counts as closed. */
export function buildOverview(lane: Lane, open: Job[], closed: ClosedJob[], projects: ProjectSummary[], opts: { labels: LabelFilter; routine: boolean; capped?: boolean }): Overview {
  const mine = (j: Job | ClosedJob) => j.lane === lane && (opts.routine || !isRoutine(j));
  const done = closed.filter(mine);
  const closedIds = new Set(done.map((j) => j.id));
  const openCards = open.filter((j) => mine(j) && !closedIds.has(j.id)).flatMap((j) => {
    const column = j.state === "draft" && j.scheduled ? "planned" : COLUMN_OF[j.state];
    return column ? [toCard(j, column, null)] : [];
  });
  openCards.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  return {
    lane,
    cards: [...openCards, ...done.map((j) => toCard(j, "done", j.closed_at))],
    projects: projects.filter((p) => p.lane === lane).map((p) => ({ id: p.id, title: p.title, label: p.label ?? null, shown: labelShown(p.label, opts.labels) })),
    capped: opts.capped ?? false,
  };
}

/** The cards of one hub project, or those that touch one repo; null means all. */
export const onlyProject = (cards: Card[], key: string | null) =>
  key === null ? cards : cards.filter((c) => c.group === key || c.repo === key || c.relatedRepos.includes(key));

export const groupTitle = (ov: Overview, key: string) =>
  key === NO_REPO_KEY ? NO_REPO_YET : (ov.projects.find((p) => p.id === key)?.title ?? key);

export type ProjectCard = { key: string; title: string; kind: "project" | "repo"; label: string | null; done: number; inProgress: number; ideas: number; latest: Card[] };

const LATEST = 5;

/** One card per hub project the label filter shows, then one per repo that has jobs. Cancelled jobs are not counted as done. */
export function boardProjects(ov: Overview): ProjectCard[] {
  const by = groupBy(ov.cards, (c) => c.group);
  const card = (key: string, kind: ProjectCard["kind"], label: string | null): ProjectCard => {
    const cards = by.get(key) ?? [];
    const done = cards.filter((c) => c.state === "done");
    return {
      key, title: groupTitle(ov, key), kind, label, done: done.length, latest: done.slice(0, LATEST),
      inProgress: cards.filter((c) => c.column === "in_progress").length, ideas: cards.filter((c) => c.column === "ideas").length,
    };
  };
  const listed = new Set(ov.projects.map((p) => p.id));
  const repos = [...by.keys()].filter((k) => !listed.has(k)).sort((a, b) => Number(a === NO_REPO_KEY) - Number(b === NO_REPO_KEY) || a.localeCompare(b));
  return [...ov.projects.filter((p) => p.shown).map((p) => card(p.id, "project", p.label)), ...repos.map((k) => card(k, "repo", null))];
}

export type Grouping = "week" | "month";
export type ClosedGroup = { key: string; title: string; count: number; periods: { key: string; title: string; cards: Card[] }[] };

/** The Monday of the instant's week in `zone`, or its month, as a day key. */
function periodKey(iso: string, by: Grouping, zone: string): string {
  const day = dayKey(iso, zone);
  return by === "month" ? `${day.slice(0, 7)}-01` : mondayOf(day);
}

const periodTitle = (key: string, by: Grouping) => {
  const text = new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", ...(by === "month" ? { month: "long" } : { month: "short", day: "numeric" }) });
  return by === "month" ? text : `Week of ${text}`;
};

/** Closed cards by project (newest close first), then by week or month, newest first; undated ones in a last group. */
export function closedGroups(ov: Overview, cards: Card[], by: Grouping, zone = DEFAULT_ZONE): ClosedGroup[] {
  const groups = groupBy(cards.filter((c) => c.column === "done"), (c) => c.group);
  return [...groups].map(([key, list]) => ({
    key, title: groupTitle(ov, key), count: list.length,
    periods: [...groupBy(list, (c) => (c.closedAt ? periodKey(c.closedAt, by, zone) : ""))].map(([k, cs]) => ({ key: k || "undated", title: k ? periodTitle(k, by) : "Date not recorded", cards: cs })),
  }));
}

const PAGE = 200;
const MAX_PAGES = 5;
/** The most closed jobs one page load reads. */
export const MAX_CLOSED = PAGE * MAX_PAGES;

export async function closedPages(c: PersonClient, filter: Omit<ClosedJobFilter, "limit" | "cursor">): Promise<{ jobs: ClosedJob[]; capped: boolean }> {
  const jobs: ClosedJob[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await c.closedJobs({ ...filter, limit: PAGE, ...(cursor ? { cursor } : {}) });
    jobs.push(...page.jobs);
    cursor = page.next_cursor;
    if (!cursor) return { jobs, capped: false };
  }
  return { jobs, capped: true };
}

/** One read of the lane's open jobs and projects and at most five pages of closed jobs; never throws for hub trouble. */
export const loadOverview = (lane: Lane, { period, routine, labels, now = Date.now() }: { period: Period; routine: boolean; labels: LabelFilter; now?: number }): Promise<HubResult<Overview>> =>
  withHub(async (c) => {
    const since = period === "all" ? {} : { since: new Date(now - Number(period) * 86_400_000).toISOString() };
    const [open, closed, projects] = await Promise.all([
      c.listJobs({ open: "1" }),
      closedPages(c, { lane, ...since, ...(routine ? { cancelled: "1" as const } : {}) }),
      c.listProjects({ lane }),
    ]);
    return buildOverview(lane, open, closed.jobs, projects, { labels, routine, capped: closed.capped });
  });

export const OLD_HUB_TEXT = "The hub needs an update before the Board works.";
/** A hub without the closed jobs route answers 404; null for any other failure. */
export const overviewFailureText = (f: HubFailure) => (f.reason === "hub_error" && f.status === 404 ? OLD_HUB_TEXT : null);
