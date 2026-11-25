import type { Job, JobInput, Lane, Question } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import { LANES } from "./labels";

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() && v.length <= max ? v.trim() : null);

/** A job from the form. The browser generates idempotency_key once per form, so a double submit returns the same job. */
export function validateJob(b: Record<string, unknown>): Valid<JobInput> {
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal or work" };
  const repo = text(b.repo, 200);
  const path = text(b.path, 500);
  const title = text(b.title, 300);
  const prompt = text(b.prompt, 20_000);
  const key = text(b.idempotency_key, 200);
  if (!repo) return { ok: false, error: "repo is required" };
  if (!path) return { ok: false, error: "path is required" };
  if (!title) return { ok: false, error: "title is required" };
  if (!prompt) return { ok: false, error: "prompt is required" };
  if (!key) return { ok: false, error: "idempotency_key is required" };
  return { ok: true, value: { lane: b.lane as Lane, repo, path, title, prompt, idempotency_key: key } };
}

export function validateAnswer(b: Record<string, unknown>): Valid<string> {
  const a = text(b.answer, 10_000);
  return a ? { ok: true, value: a } : { ok: false, error: "answer is required" };
}

export const loadJobs = (): Promise<HubResult<Job[]>> => withHub((c) => c.listJobs());

/** Questions still waiting for an answer, in job order. */
export function openQuestions(jobs: Job[]): { job: Job; question: Question }[] {
  return jobs.flatMap((job) => (job.questions ?? []).filter((q) => q.answer === null).map((question) => ({ job, question })));
}
