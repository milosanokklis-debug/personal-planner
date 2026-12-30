import type { Job, Question } from "@ops-hub/client";
import type { EtaPlan } from "./eta";
import { loadEtas } from "./etas";
import { withHub, type HubResult } from "./hub";
import { gatedJobs } from "./jobs-gate";

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

export function validateAnswer(b: Record<string, unknown>): Valid<string> {
  const a = text(b.answer, 10_000);
  return a ? { ok: true, value: a } : { ok: false, error: "answer is required" };
}

/** Every hub job, through the shared change-gated list. */
export const loadJobs = (): Promise<HubResult<Job[]>> => withHub((c) => gatedJobs(c));

/** One job with its whole progress log (a job list carries only the latest entries, hub v3.47). */
export const loadJob = (id: string): Promise<HubResult<Job>> => withHub((c) => c.getJob(id));

export type JobWithEta = Job & { /** null for a closed job. */ eta?: EtaPlan | null };

/** `loadJob` with its ETA; without the job list the queue ahead of it is not counted. */
export const loadJobWithEta = (id: string): Promise<HubResult<JobWithEta>> => withHub(async (c) => {
  const [job, listed] = await Promise.all([c.getJob(id), gatedJobs(c).catch((e: unknown) => {
    console.warn(`job ${id}: job list not read, its ETA ignores the queue: ${e instanceof Error ? e.message : String(e)}`);
    return [];
  })]);
  const { jobs } = await loadEtas(c, [job, ...listed.filter((j) => j.id !== id)], [], (j) => j.id === id);
  return { ...job, eta: jobs[id] ?? null };
});

/** Questions still waiting for an answer, in job order. */
export function openQuestions(jobs: Job[]): { job: Job; question: Question }[] {
  return jobs.flatMap((job) => (job.questions ?? []).filter((q) => q.answer === null).map((question) => ({ job, question })));
}
