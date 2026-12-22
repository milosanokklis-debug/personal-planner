import type { CheckItem, JobCheck, Lane, OwnerTodo, OwnerTodoState } from "@ops-hub/client";
import { withHub, type HubFailure, type HubResult, type PersonClient } from "./hub";
import { closedPages } from "./work-mode-overview";

/** The Taskmaster's checks of finished jobs and the owner's to-dos (hub v3.97), without the fields the pages do not show. Client-safe types. */
export const GROUPS = [
  { key: "waiting", title: "Waiting" },
  { key: "checking", title: "Being checked" },
  { key: "problems", title: "With problems" },
  { key: "waits_owner", title: "Waits for you" },
  { key: "cannot_verify", title: "Cannot verify" },
  { key: "confirmed", title: "Checked" },
] as const;
export type GroupKey = (typeof GROUPS)[number]["key"];

export type CheckView = {
  id: string;
  jobId: string;
  status: GroupKey;
  reason: string | null;
  /** When it was queued, claimed or settled, by its status. */
  at: string | null;
  versions: Record<string, string>;
  items: CheckItem[];
};
type ListedCheck = CheckView & { jobTitle: string };
export type TodoView = { id: string; jobId: string; jobTitle: string; title: string; steps: string; blocks: string; state: OwnerTodoState; closedAt: string | null };
/** How a to-do was closed: the answer of the tick and dismiss routes. */
export type TodoClosed = Pick<TodoView, "state" | "closedAt">;
export type ChecksData = { off: boolean; groups: Record<GroupKey, ListedCheck[]>; todos: TodoView[] };

type Listed<T> = T & { job_title: string };
/** When each done job closed, by job id. */
type Finishes = Map<string, string | null>;

const statusOf = (c: JobCheck): GroupKey => (c.state === "settled" ? c.outcome ?? "cannot_verify" : c.state);

function checkView(c: JobCheck): CheckView {
  const at = { waiting: c.queued_at, checking: c.claimed_at, settled: c.settled_at }[c.state];
  return { id: c.id, jobId: c.job_id, status: statusOf(c), reason: c.reason, at, versions: c.versions, items: c.items };
}

const todoView = (t: Listed<OwnerTodo>): TodoView =>
  ({ id: t.id, jobId: t.job_id, jobTitle: t.job_title, title: t.title, steps: t.steps, blocks: t.blocks, state: t.state, closedAt: t.closed_at });

/** Each job's check of the highest round. */
function newestPerJob<T extends JobCheck>(checks: T[]): T[] {
  const by = new Map<string, T>();
  for (const c of checks) if (c.round > (by.get(c.job_id)?.round ?? -1)) by.set(c.job_id, c);
  return [...by.values()];
}

/** A finish after the check, or a reopened job, takes the mark away. */
const confirmsFinish = (c: JobCheck, finishes: Finishes) =>
  c.outcome === "confirmed" && c.job_closed_at !== null && finishes.get(c.job_id) === c.job_closed_at;

const jobsWithOpenTodo = (todos: OwnerTodo[]) => new Set(todos.filter((t) => t.state === "open").map((t) => t.job_id));

/** Each job in the group of its newest check, newest first; a confirmed job waits for the owner while a to-do is open, and is in none once it was reopened. */
export function groupChecks(checks: Listed<JobCheck>[], finishes: Finishes, todos: OwnerTodo[]): ChecksData["groups"] {
  const groups: ChecksData["groups"] = { waiting: [], checking: [], problems: [], waits_owner: [], cannot_verify: [], confirmed: [] };
  const asking = jobsWithOpenTodo(todos);
  for (const c of newestPerJob(checks)) {
    const confirmed = c.outcome === "confirmed";
    if (confirmed && !confirmsFinish(c, finishes)) continue;
    const status = confirmed && asking.has(c.job_id) ? "waits_owner" : statusOf(c);
    groups[status].push({ ...checkView(c), status, jobTitle: c.job_title });
  }
  for (const list of Object.values(groups)) list.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));
  return groups;
}

/** When the done jobs closed that a confirmed check can confirm. No read when no check is confirmed. */
async function finishesOf(c: PersonClient, lane: Lane, checks: JobCheck[]): Promise<Finishes> {
  const since = checks.flatMap((x) => (x.outcome === "confirmed" && x.job_closed_at ? [x.job_closed_at] : [])).sort()[0];
  if (!since) return new Map();
  const { jobs } = await closedPages(c, { lane, since });
  return new Map(jobs.filter((j) => j.state === "done").map((j) => [j.id, j.closed_at]));
}

export async function fetchChecks(c: PersonClient, lane: Lane): Promise<ChecksData> {
  const [{ checks }, { todos }, settings] = await Promise.all([c.listChecks({ lane }), c.listOwnerTodos({ lane }), c.getSettings()]);
  return { off: settings.taskmaster_daily === 0, groups: groupChecks(checks, await finishesOf(c, lane, checks), todos), todos: todos.map(todoView) };
}

/** One job's checks, newest first, with the fix jobs they led to and the to-dos still open. */
export type JobCheckView = {
  checked: boolean;
  checks: CheckView[];
  fixes: { checkId: string; jobId: string; title: string }[];
  todos: Pick<TodoView, "id" | "title">[];
};

export async function fetchJobCheck(c: PersonClient, id: string): Promise<JobCheckView> {
  const s = await c.jobCheck(id);
  return {
    checked: s.checked, checks: s.history.map(checkView),
    fixes: s.fixes.map((f) => ({ checkId: f.check_id, jobId: f.fix_job_id, title: f.title })),
    todos: s.todos.filter((t) => t.state === "open").map((t) => ({ id: t.id, title: t.title })),
  };
}

const isOldHub = (f: HubFailure) => f.reason === "hub_error" && f.status === 404;

/** The Checks page's data; "hidden" from a hub before v3.97. */
export async function loadChecks(lane: Lane): Promise<HubResult<ChecksData | "hidden">> {
  const r = await withHub((c) => fetchChecks(c, lane));
  return !r.ok && isOldHub(r) ? { ok: true, value: "hidden" } : r;
}

/** What every page shows: the lane's jobs with the mark, and the open to-dos on the nav item (null: not known). */
export type LaneMarks = { /** false: the hub has no checks yet. */ nav: boolean; checked: string[]; openTodos: number | null };

async function readMarks(lane: Lane): Promise<LaneMarks> {
  const r = await withHub(async (c) => {
    const [{ checks }, { todos }] = await Promise.all([c.listChecks({ lane }), c.listOwnerTodos({ lane, state: "open" })]);
    const finishes = await finishesOf(c, lane, checks);
    const asking = jobsWithOpenTodo(todos);
    return { nav: true, checked: newestPerJob(checks).filter((x) => confirmsFinish(x, finishes) && !asking.has(x.job_id)).map((x) => x.job_id), openTodos: todos.length };
  });
  return r.ok ? r.value : { nav: !isOldHub(r), checked: [], openTodos: null };
}

// Resource budget: at most one read a minute per lane, on page loads only: about 400 check rows, 200 to-do rows and the
// lane's closed jobs since the oldest confirmed finish (201 rows a page).
const MARKS_EVERY_MS = 60_000;
const MARKS_WAIT_MS = 2_000;
// On globalThis: Next bundles each route and page apart, and the to-do routes must drop the pages' cached marks too.
const g = globalThis as unknown as { __opsLaneMarks?: Map<Lane, { at: number; marks: Promise<LaneMarks> }> };
const cache = (g.__opsLaneMarks ??= new Map());

export const clearLaneMarks = () => cache.clear();

/** Never fails a page, and holds it at most two seconds; a slower answer serves the next page. */
export function laneMarks(lane: Lane): Promise<LaneMarks> {
  const now = Date.now();
  let hit = cache.get(lane);
  if (!hit || now - hit.at >= MARKS_EVERY_MS) {
    hit = { at: now, marks: readMarks(lane) };
    cache.set(lane, hit);
  }
  const late = new Promise<LaneMarks>((done) => setTimeout(done, MARKS_WAIT_MS, { nav: true, checked: [], openTodos: null }));
  return Promise.race([hit.marks, late]);
}
