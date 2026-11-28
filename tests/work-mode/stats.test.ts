import { describe, expect, it } from "vitest";
import type { HubEvent, Job, ProgressEntry, Task } from "@ops-hub/client";
import {
  completionTrend, dayKey, eventActivity, jobOutcomes, lastDays, prActivity, projectRows, repoToSlug, slugToRepo,
  tasksByKind, tasksByStatus, upcomingDeadlines, usageSeries,
} from "@/lib/ops/work-mode-stats";

// Noon in New York on Fri 27 Nov 2026.
const NOW = Date.parse("2026-11-27T17:00:00Z");

const prog = (over: Partial<ProgressEntry>): ProgressEntry => ({ id: "p", job_id: "j", at: "2026-11-20T15:00:00Z", actor: "a", text: "t", issue_url: null, pr_url: null, step: null, of: null, ...over });
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: "2026-11-26T15:00:00Z", ...over,
});
const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "personal", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});
const ev = (id: number, at: string, type: string, data: Record<string, unknown> = {}, subject = `s${id}`): HubEvent => ({ id, at, actor: "hub", type, subject_id: subject, data });

describe("days", () => {
  it("buckets by the New York calendar day and steps over DST", () => {
    expect(dayKey("2026-11-27T03:00:00Z")).toBe("2026-11-26");
    const keys = lastDays(Date.parse("2026-11-03T12:00:00Z"), 5);
    expect(keys).toEqual(["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]);
  });
});

describe("PRs from hub jobs", () => {
  const jobs = [
    // opened on the 20th (first progress with a PR), still open
    job({ id: "a", progress: [prog({ at: "2026-11-21T15:00:00Z", pr_url: "https://gh/pr/1" }), prog({ at: "2026-11-20T15:00:00Z", pr_url: "https://gh/pr/1" })] }),
    // opened on the 22nd, closed (done) on the 26th
    job({ id: "b", state: "done", pr_url: "https://gh/pr/2", progress: [prog({ at: "2026-11-22T15:00:00Z", pr_url: "https://gh/pr/2" })], last_activity_at: "2026-11-26T15:00:00Z" }),
    // PR on the job only: opened at last activity; failed -> closed the same day
    job({ id: "c", state: "failed", pr_url: "https://gh/pr/3", last_activity_at: "2026-11-25T15:00:00Z" }),
    // no PR at all
    job({ id: "d", state: "done" }),
  ];

  it("counts PRs opened and closed per day and the PRs open now", () => {
    const s = prActivity(jobs, NOW, 30);
    expect(s.series).toHaveLength(30);
    const at = (d: string) => s.series.find((x) => x.day === d)!;
    expect(at("2026-11-20")).toMatchObject({ opened: 1, closed: 0 });
    expect(at("2026-11-22")).toMatchObject({ opened: 1, closed: 0 });
    expect(at("2026-11-25")).toMatchObject({ opened: 1, closed: 1 });
    expect(at("2026-11-26")).toMatchObject({ opened: 0, closed: 1 });
    expect(s).toMatchObject({ open: 1, opened: 3, closed: 2 });
  });

  it("success rate is done over finished jobs; the rest is in progress", () => {
    expect(jobOutcomes(jobs)).toEqual({ done: 2, failed: 1, inProgress: 1, total: 4, successRate: 2 / 3 });
    expect(jobOutcomes([job({})]).successRate).toBeNull();
  });
});

describe("projects", () => {
  it("groups jobs by repo with states, owner questions, PRs and the latest step", () => {
    const rows = projectRows([
      job({ id: "a", repo: "o/one", state: "building", progress: [prog({ at: "2026-11-25T10:00:00Z", step: 2, of: 5 }), prog({ at: "2026-11-26T10:00:00Z", step: 3, of: 5 })], last_activity_at: "2026-11-26T10:00:00Z" }),
      job({ id: "b", repo: "o/one", state: "done", pr_url: "https://gh/pr/9", last_activity_at: "2026-11-20T10:00:00Z" }),
      job({ id: "c", repo: "o/two", state: "needs_answers", last_activity_at: "2026-11-27T10:00:00Z", questions: [
        { id: "q1", job_id: "c", text: "?", answer: null, asked_at: "x", answered_at: null, audience: "owner" },
        { id: "q2", job_id: "c", text: "?", answer: null, asked_at: "x", answered_at: null, audience: "steven" },
      ] }),
      job({ id: "d", repo: "not a repo", state: "done", last_activity_at: "2026-11-01T10:00:00Z" }),
    ]);
    expect(rows.map((r) => r.repo)).toEqual(["o/two", "o/one", "not a repo"]);
    expect(rows[0]).toMatchObject({ status: "needs_you", openQuestions: 1, jobs: 1, threadable: true });
    expect(rows[1]).toMatchObject({ status: "running", jobs: 2, open: 1, byState: { building: 1, done: 1 }, step: { step: 3, of: 5 }, prs: [{ url: "https://gh/pr/9", open: false }] });
    expect(rows[2]).toMatchObject({ status: "done", threadable: false });
  });

  it("encodes the repo for the URL and rejects anything that is not owner/repo", () => {
    expect(repoToSlug("o/r.x")).toBe("o~r.x");
    expect(slugToRepo("o~r.x")).toBe("o/r.x");
    expect(slugToRepo("o~r~x")).toBeNull();
    expect(slugToRepo("..")).toBeNull();
  });
});

describe("events", () => {
  it("counts events per day by kind; days after a cut-short window are unknown", () => {
    const events = [ev(1, "2026-11-27T15:00:00Z", "job.created"), ev(2, "2026-11-27T16:00:00Z", "task.updated"), ev(3, "2026-11-26T15:00:00Z", "proposal.created"), ev(4, "2025-01-01T00:00:00Z", "job.created")];
    const days = eventActivity(events, NOW, 84);
    expect(days).toHaveLength(84);
    expect(days.at(-1)).toEqual({ day: "2026-11-27", jobs: 1, tasks: 1, total: 2 });
    expect(days.at(-2)).toEqual({ day: "2026-11-26", jobs: 0, tasks: 0, total: 1 });
    const cut = eventActivity(events, NOW, 3, "2026-11-26T15:00:00Z");
    expect(cut.map((d) => d.total)).toEqual([0, 1, null]);
  });

  it("completion trend counts done progress answers and done updates once per task per day", () => {
    const events = [
      ev(1, "2026-11-27T15:00:00Z", "task.progress", { answer: "done" }, "t1"),
      ev(2, "2026-11-27T16:00:00Z", "task.updated", { status: "done" }, "t1"),
      ev(3, "2026-11-27T16:00:00Z", "task.updated", { status: "done" }, "t2"),
      ev(4, "2026-11-26T16:00:00Z", "task.progress", { answer: "partly" }, "t3"),
    ];
    const t = completionTrend(events, NOW, 30);
    expect(t.at(-1)).toEqual({ day: "2026-11-27", value: 2 });
    expect(t.reduce((s, d) => s + d.value, 0)).toBe(2);
  });
});

describe("tasks", () => {
  const tasks = [
    task({ id: "1", due_at: "2026-11-28T15:00:00Z", kind: "homework" }),
    task({ id: "2", due_at: "2026-12-20T15:00:00Z" }),
    task({ id: "3", due_at: "2026-11-26T15:00:00Z" }),
    task({ id: "4", due_at: "2026-11-29T15:00:00Z", status: "done" }),
    task({ id: "5", due_at: "2026-12-01T15:00:00Z", status: "in_progress", kind: "email" }),
  ];
  it("deadlines are open tasks due in the next 14 days, soonest first", () => {
    expect(upcomingDeadlines(tasks, NOW).map((t) => t.id)).toEqual(["1", "5"]);
  });
  it("counts by status and kind in a fixed order", () => {
    expect(tasksByStatus(tasks)).toEqual([{ key: "open", count: 3 }, { key: "in_progress", count: 1 }, { key: "done", count: 1 }, { key: "dropped", count: 0 }]);
    expect(tasksByKind(tasks).find((c) => c.key === "homework")!.count).toBe(1);
  });
});

describe("usage", () => {
  it("builds ok / near_limit bands per lane and the share near the limit", () => {
    const s = usageSeries([
      { lane: "work", state: "ok", sampled_at: "2026-11-27T13:00:00Z" },
      { lane: "work", state: "ok", sampled_at: "2026-11-27T14:00:00Z" },
      { lane: "work", state: "near_limit", sampled_at: "2026-11-27T15:00:00Z" },
    ], NOW, 7);
    expect(s.since).toBe("2026-11-27T13:00:00Z");
    const work = s.lanes.find((l) => l.lane === "work")!;
    expect(work.segments).toEqual([
      { from: "2026-11-27T13:00:00.000Z", to: "2026-11-27T15:00:00.000Z", state: "ok" },
      { from: "2026-11-27T15:00:00.000Z", to: "2026-11-27T17:00:00.000Z", state: "near_limit" },
    ]);
    expect(work.nearShare).toBe(0.5);
    expect(s.lanes.find((l) => l.lane === "personal")).toEqual({ lane: "personal", segments: [], nearShare: null });
  });
});

describe("empty input", () => {
  it("gives empty or zero series, never NaN", () => {
    const all = JSON.stringify([
      prActivity([], NOW), jobOutcomes([]), projectRows([]), eventActivity([], NOW), completionTrend([], NOW),
      tasksByStatus([]), tasksByKind([]), upcomingDeadlines([], NOW), usageSeries([], NOW),
    ]);
    expect(all).not.toContain("NaN");
    expect(all).not.toContain("null,\"total\":null");
    expect(prActivity([], NOW)).toMatchObject({ open: 0, opened: 0, closed: 0 });
    expect(usageSeries([], NOW).since).toBeNull();
  });
});
