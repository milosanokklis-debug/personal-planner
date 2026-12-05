import type { Job, Question } from "@ops-hub/client";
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

/** Questions still waiting for an answer, in job order. */
export function openQuestions(jobs: Job[]): { job: Job; question: Question }[] {
  return jobs.flatMap((job) => (job.questions ?? []).filter((q) => q.answer === null).map((question) => ({ job, question })));
}
