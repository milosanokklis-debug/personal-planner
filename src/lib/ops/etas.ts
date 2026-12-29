import type { JobHistoryItem } from "@ops-hub/client";
import { hasStarted, isOver, jobPlan, listedStart, sizeOf, type EtaFacts, type EtaPlan } from "./eta";
import type { PersonClient } from "./hub";
import type { Job } from "./job-state";
import { projectPlan, sectionSpan, type EtaProject } from "./project-eta";

/** The plans of all open jobs and projects by id, as the pages get them. */
export type Etas = { jobs: Record<string, EtaPlan>; projects: Record<string, EtaPlan> };

// Resource budget (ops-hub budget/d1-budget.json, GET /v1/jobs/history?limit=100): one read serves the three lanes, at most 8 a
// day and one more after a restart, failed ones too, and only while an open job or section has no size.
const HISTORY_MS = 3 * 3_600_000;
// GET /jobs/:id (its own entry there): once per build, answer or new handoff whose start left the list's 20 progress entries;
// a failed read is tried again after this long.
const START_RETRY_MS = 3_600_000;
const HISTORY_JOBS = 100;

/** `found`: 0 when the job has no start entry, null when it could not be read. */
type Start = { claim: string; at: number; found: Promise<number | null> };
type Reads = { history: { at: number; items: Promise<JobHistoryItem[]> } | null; starts: Map<string, Start> };
// On globalThis: Next bundles each route and page apart, and they share these reads.
const g = globalThis as unknown as { __opsEtaReads?: Reads };
const reads = () => (g.__opsEtaReads ??= { history: null, starts: new Map() });

/** Changes whenever the hub may let a Builder claim the job again: an answer or a new handoff keeps `attempts`. */
const claimOf = (j: Job) => [j.attempts, j.handoff_at, ...(j.questions ?? []).map((q) => q.answered_at)].join(" ");

const warn = (what: string) => (e: unknown) => console.warn(`ops eta: ${what} not read: ${e instanceof Error ? e.message : String(e)}`);

function readHistory(c: PersonClient): Promise<JobHistoryItem[]> {
  const r = reads();
  if (r.history && Date.now() - r.history.at < HISTORY_MS) return r.history.items;
  const before = r.history?.items ?? Promise.resolve([]);
  const items = c.jobHistory({ limit: HISTORY_JOBS }).catch((e: unknown) => {
    warn("job history")(e);
    return before;
  });
  r.history = { at: Date.now(), items };
  return items;
}

/** The newest build start of each open job: from the list when it shows one, else kept, else read once. */
async function buildStarts(c: PersonClient, open: Job[]): Promise<Record<string, number>> {
  const { starts } = reads();
  const found = await Promise.all(open.map(async (j) => {
    const claim = claimOf(j);
    const listed = listedStart(j);
    if (listed) starts.set(j.id, { claim, at: Date.now(), found: Promise.resolve(listed) });
    let kept = starts.get(j.id);
    const start = await kept?.found;
    const missing = kept?.claim !== claim || (start === null && Date.now() - kept.at >= START_RETRY_MS);
    if (j.progress_truncated && hasStarted(j) && missing && starts.get(j.id) === kept) {
      kept = {
        claim, at: Date.now(),
        found: c.getJob(j.id).then((full) => listedStart(full) ?? 0).catch((e: unknown) => {
          warn(`job ${j.id}`)(e);
          return null;
        }),
      };
      starts.set(j.id, kept);
    }
    return [j.id, await starts.get(j.id)?.found] as const;
  }));
  return Object.fromEntries(found.filter((f): f is [string, number] => typeof f[1] === "number"));
}

/** The ETA plans of `jobs`' open jobs and of `projects`; `jobs` is the hub's whole list, for the queue and the history. Never fails on an extra read. */
export async function loadEtas(c: PersonClient, jobs: Job[], projects: EtaProject[], shown: (j: Job) => boolean = () => true): Promise<Etas> {
  const open = jobs.filter((j) => !isOver(j));
  for (const j of jobs) if (isOver(j)) reads().starts.delete(j.id);

  const facts: EtaFacts = { jobs, history: [], starts: await buildStarts(c, open) };
  const needsHistory = open.some((j) => !sizeOf(j, facts)) || projects.some((p) => p.sections.ready + p.sections.blocked + p.sections.failed > 0 && !sectionSpan(p, facts));
  if (needsHistory) facts.history = await readHistory(c);

  const planned = <T extends { id: string }>(items: T[], plan: (item: T) => EtaPlan | null) =>
    Object.fromEntries(items.map((i) => [i.id, plan(i)]).filter((e): e is [string, EtaPlan] => e[1] !== null));
  return { jobs: planned(open.filter(shown), (j) => jobPlan(j, facts)), projects: planned(projects, (p) => projectPlan(p, facts)) };
}
