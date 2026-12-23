import type { CheckOutcome, ClosedJob, JobCheck, OwnerTodo } from "@ops-hub/client";

/** Hub v3.97 rows for the Taskmaster views (vitest and tests/e2e/mock-hub.mjs). Fake text only. */
export const T0 = "2026-12-15T17:00:00.000Z";
export const T1 = "2026-12-16T17:00:00.000Z";
export const T2 = "2026-12-17T17:00:00.000Z";

export const check = (job_id: string, o: Partial<JobCheck> = {}): JobCheck & { job_title: string } => {
  const round = o.round ?? 1;
  return {
    id: `chk-${job_id}-${round}`, job_id, job_title: `Job ${job_id}`, lane: "work", round, trigger: "done", state: "settled", outcome: null, items: [], versions: {},
    reason: null, job_closed_at: T0, device_id: "dev-secret-name", tries: 1, not_before: null, queued_at: T0, claimed_at: T1, lease_expires_at: null, settled_at: T1, ...o,
  };
};

export const settled = (job_id: string, outcome: CheckOutcome, o: Partial<JobCheck> = {}) =>
  check(job_id, {
    outcome, versions: { "acme/api": "abc1234".padEnd(40, "0") },
    items: [
      { title: "Sign in works", kind: "e2e", status: "pass", where: "live", proof: [{ kind: "cmd", command: "npx playwright test sign-in", exit: 0, excerpt: "1 passed" }] },
      { title: "The report opens", kind: "check", status: outcome === "problems" ? "fail" : "pass", where: "copy", proof: [{ kind: "ref", ref: "src/report.ts:12" }] },
    ],
    ...o,
  });

export const closedJob = (id: string, closed_at: string | null = T0, o: Partial<ClosedJob> = {}): ClosedJob => ({
  id, lane: "work", repo: "acme/api", related_repos: [], title: `Job ${id}`, state: "done", pr_url: null, pr_urls: [], project_id: null, project_role: null,
  auditor: null, agent: null, created_at: T0, closed_at, ...o,
});

export const todo = (id: string, job_id: string, o: Partial<OwnerTodo> = {}): OwnerTodo & { job_title: string } => ({
  id, lane: "work", job_id, job_title: `Job ${job_id}`, fingerprint: `${job_id}:${id}`, title: `Step ${id}`, steps: "1. Open https://example.test/settings.\n2. Turn on alerts",
  blocks: "Alerts are not sent", state: "open", created_by: "device:pc", created_at: T1, closed_by: null, closed_at: null, ...o,
});
