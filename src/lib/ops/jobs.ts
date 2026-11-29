import type { Job, Question } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

export function validateAnswer(b: Record<string, unknown>): Valid<string> {
  const a = text(b.answer, 10_000);
  return a ? { ok: true, value: a } : { ok: false, error: "answer is required" };
}

export const loadJobs = (): Promise<HubResult<Job[]>> => withHub((c) => c.listJobs());

/** Questions still waiting for an answer, in job order. */
export function openQuestions(jobs: Job[]): { job: Job; question: Question }[] {
  return jobs.flatMap((job) => (job.questions ?? []).filter((q) => q.answer === null).map((question) => ({ job, question })));
}
