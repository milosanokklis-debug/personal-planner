import { describe, expect, it } from "vitest";
import type { Flag, FlagKind, HubEvent, Job, ProgressEntry, Task } from "@ops-hub/client";
import {
  buildStartAt, completionTrend, dayKey, eventActivity, formatDuration, jobOutcomes, lastDays, opsStats, prActivity, projectRows, repoToSlug, slugToRepo,
  tasksByKind, tasksByStatus, upcomingDeadlines, usageSeries,
} from "@/lib/ops/work-mode-stats";
import type { Job as ReadJob } from "@/lib/ops/job-state";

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

  it("a cancelled job is closed but counts as neither done nor failed", () => {
    const cancelled: ReadJob = { ...job({}), state: "cancelled" };
    expect(jobOutcomes([job({ state: "done" }), cancelled])).toEqual({ done: 1, failed: 0, inProgress: 0, total: 2, successRate: 1 });
    const s = opsStats([cancelled, job({ state: "failed" })], NOW);
    expect(s.byState.map((c) => c.key)).toEqual(["failed", "cancelled"]);
    expect(s.last7.failed).toBe(1);
  });

  it("a cancelled job with a PR does not lower the PR pass rate", () => {
    const cancelled: ReadJob = { ...job({ pr_url: "https://github.com/o/r/pull/2" }), state: "cancelled" };
    const s = opsStats([job({ state: "done", pr_url: "https://github.com/o/r/pull/1" }), cancelled], NOW);
    expect(s.passRate).toEqual({ rate: 1, passed: 1, total: 1 });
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

  it("round-trips every sidebar link: encoded (as in the URL) and decoded (as Next hands it over)", () => {
    for (const r of ["acme/api", "me/dotfiles", "a.b/c-d_e"]) {
      expect(slugToRepo(encodeURIComponent(repoToSlug(r)))).toBe(r);
      expect(slugToRepo(decodeURIComponent(encodeURIComponent(repoToSlug(r))))).toBe(r);
    }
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

describe("opsStats", () => {
  const flag = (kind: FlagKind, over: Partial<Flag> = {}): Flag => ({ id: `f-${kind}`, job_id: "j", kind, reason: "r", set_by: "w", set_at: "2026-11-25T02:00:00Z", cleared_at: null, cleared_by: null, ...over });
  const H = 3_600_000;
  // a job built from a "builder started" entry to a PR `mins` minutes later
  const built = (id: string, start: string, mins: number, over: Partial<Job> = {}) =>
    job({
      id,
      progress: [
        prog({ at: "2026-11-01T10:00:00Z", text: "qualifier started on x" }),
        prog({ at: start, text: "Builder started on agent@x" }),
        prog({ at: new Date(Date.parse(start) + mins * 60_000).toISOString(), pr_url: `https://gh/pr/${id}` }),
      ],
      ...over,
    });

  it("counts jobs per state in lifecycle order, only states that have jobs", () => {
    const s = opsStats([job({ state: "done" }), job({ state: "draft" }), job({ state: "building" }), job({ state: "done" })], NOW);
    expect(s.byState).toEqual([{ key: "draft", count: 1 }, { key: "building", count: 1 }, { key: "done", count: 2 }]);
  });

  it("build time is the median from the builder entry to the PR; odd and even n", () => {
    const a = built("a", "2026-11-20T10:00:00Z", 30);
    const b = built("b", "2026-11-20T10:00:00Z", 60);
    const c = built("c", "2026-11-20T10:00:00Z", 120);
    expect(opsStats([a, b, c], NOW).buildTime).toEqual({ medianMs: H, n: 3 });
    expect(opsStats([a, b], NOW).buildTime).toEqual({ medianMs: 0.75 * H, n: 2 });
  });

  it("falls back to the first non-qualifier entry; skips jobs with no progress or a negative span; null when none", () => {
    const fallback = job({ progress: [prog({ at: "2026-11-20T09:00:00Z", text: "qualifier started" }), prog({ at: "2026-11-20T10:00:00Z", text: "issue opened" }), prog({ at: "2026-11-20T10:35:00Z", pr_url: "https://gh/pr/f" })] });
    expect(buildStartAt(fallback)).toBe("2026-11-20T10:00:00Z");
    const noProgress = job({ pr_url: "https://gh/pr/n" });
    const negative = job({ pr_url: "https://gh/pr/x", last_activity_at: "2026-11-19T00:00:00Z", progress: [prog({ at: "2026-11-20T10:00:00Z", text: "builder started" })] });
    expect(opsStats([fallback, noProgress, negative], NOW).buildTime).toEqual({ medianMs: 35 * 60_000, n: 1 });
    expect(opsStats([noProgress, job({})], NOW).buildTime).toEqual({ medianMs: null, n: 0 });
    const onlyPr = job({ progress: [prog({ at: "2026-11-20T10:00:00Z", text: "PR opened", pr_url: "https://gh/pr/o" })] });
    expect(opsStats([onlyPr], NOW).buildTime).toEqual({ medianMs: null, n: 0 });
  });

  it("pass rate is done over closed jobs with a PR; failed and dead count as not passed", () => {
    const s = opsStats([
      job({ state: "done", pr_url: "https://gh/pr/1" }),
      job({ state: "failed", pr_url: "https://gh/pr/2" }),
      job({ state: "dead", pr_url: "https://gh/pr/3" }),
      job({ state: "done" }), // no PR
      job({ state: "review", pr_url: "https://gh/pr/4" }), // not closed
    ], NOW);
    expect(s.passRate).toEqual({ rate: 1 / 3, passed: 1, total: 3 });
    expect(opsStats([job({ state: "done" }), job({ state: "review", pr_url: "https://gh/pr/4" })], NOW).passRate.rate).toBeNull();
  });

  it("counts active devops and HELPMEE flags; cleared flags do not count", () => {
    const s = opsStats([
      job({ flags: [flag("devops")] }),
      job({ flags: [flag("devops"), flag("helpmee")] }),
      job({ flags: [flag("helpmee", { cleared_at: "2026-11-26T00:00:00Z" }), flag("devops", { cleared_at: "2026-11-26T00:00:00Z" })] }),
      job({ flags: [flag("stalled")] }),
    ], NOW);
    expect(s).toMatchObject({ devops: 2, helpmee: 1 });
  });

  it("last 7 days uses New York days: 23:30 local on day -7 is out, 00:30 on day -6 is in", () => {
    // NOW is Fri 27 Nov; the window is 21..27 Nov. 23:30 EST on 20 Nov = 04:30Z on 21 Nov.
    const out = job({ state: "done", last_activity_at: "2026-11-21T04:30:00Z" });
    const inn = job({ state: "done", last_activity_at: "2026-11-21T05:30:00Z" });
    const failed = job({ state: "dead", last_activity_at: "2026-11-27T15:00:00Z" });
    const pr = built("p", "2026-11-25T10:00:00Z", 80, { state: "review" });
    const oldPr = built("o", "2026-11-10T10:00:00Z", 10, { state: "review" });
    const s = opsStats([out, inn, failed, pr, oldPr], NOW);
    expect(s.last7.series.map((d) => d.day)).toEqual(lastDays(NOW, 7));
    expect(s.last7.series[0]).toEqual({ day: "2026-11-21", done: 1, failed: 0, prs: 0 });
    expect(s.last7.series[4]).toEqual({ day: "2026-11-25", done: 0, failed: 0, prs: 1 });
    expect(s.last7).toMatchObject({ done: 1, failed: 1, prs: 1, buildTime: { medianMs: 80 * 60_000, n: 1 } });
    expect(s.buildTime.n).toBe(2);
  });

  it("formats durations", () => {
    expect(formatDuration(null)).toBe("–");
    expect(formatDuration(35 * 60_000)).toBe("35m");
    expect(formatDuration(80 * 60_000)).toBe("1h 20m");
    expect(formatDuration(51 * H)).toBe("2d 3h");
  });
});
