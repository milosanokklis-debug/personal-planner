import { describe, expect, it } from "vitest";
import type { Job } from "@ops-hub/client";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";

// Noon in New York on Sun 29 Nov 2026.
const NOW = Date.parse("2026-11-29T17:00:00Z");
const at = (min: number) => new Date(NOW - min * 60_000).toISOString();
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: at(10), ...over,
});
const q = (id: string, answer: string | null = null, audience?: "owner" | "steven") => ({
  id, job_id: "x", text: `question ${id}`, answer, asked_at: at(30), answered_at: answer ? at(5) : null, ...(audience ? { audience } : {}),
});
const flag = (kind: "question" | "helpmee" | "stalled" | "devops", cleared = false) => ({
  id: `f-${kind}`, job_id: "x", kind, reason: `${kind} reason`, set_by: "device:pc", set_at: at(20), cleared_at: cleared ? at(1) : null, cleared_by: null,
});

// o/shared is in both lanes; o/old has only closed work jobs.
const JOBS: Job[] = [
  job({ id: "w-build", repo: "o/shared", state: "building", last_activity_at: at(50) }),
  job({ id: "w-approve", repo: "o/web", state: "awaiting_approval", title: "Dark mode", last_activity_at: at(5) }),
  job({ id: "w-answers", repo: "o/shared", state: "needs_answers", title: "Rate limits", questions: [q("q1"), q("q2"), q("q3", "yes")], flags: [flag("question")], last_activity_at: at(1) }),
  job({ id: "w-help", repo: "o/web", state: "review", flags: [flag("helpmee")], last_activity_at: at(100) }),
  job({ id: "w-qflag", repo: "o/web", state: "building", flags: [flag("question")], last_activity_at: at(200) }),
  job({ id: "w-ownerq", repo: "o/web", state: "running", questions: [q("legacy")], last_activity_at: at(300) }),
  job({ id: "w-cleared", repo: "o/web", state: "building", flags: [flag("helpmee", true), flag("question", true)], questions: [q("a", "done")], last_activity_at: at(20) }),
  job({ id: "w-steven", repo: "o/web", state: "building", questions: [q("s", null, "steven")], flags: [flag("devops")], last_activity_at: at(30) }),
  job({ id: "w-old-done", repo: "o/old", state: "done", pr_url: "https://gh/pr/1", flags: [flag("helpmee")], questions: [q("left")], last_activity_at: at(60) }),
  job({ id: "w-old-failed", repo: "o/old", state: "failed", last_activity_at: at(70) }),
  job({ id: "p-draft", lane: "personal", repo: "me/dotfiles", state: "draft", last_activity_at: at(2) }),
  job({ id: "p-approve", lane: "personal", repo: "o/shared", state: "awaiting_approval", questions: [q("pq")], last_activity_at: at(3) }),
  job({ id: "p-done", lane: "personal", repo: "o/shared", state: "done", last_activity_at: at(4) }),
];

describe("buildDashboard", () => {
  const work = buildDashboard(JOBS, "work", NOW);
  const personal = buildDashboard(JOBS, "personal", NOW);

  it("keeps the lanes apart: no job of the other lane, and a shared repo counts per lane", () => {
    const ids = (d: typeof work) => d.needsYou.map((j) => j.id);
    expect(ids(work).some((id) => id.startsWith("p-"))).toBe(false);
    expect(ids(personal)).toEqual(["p-approve"]);
    expect(work.repos.find((r) => r.repo === "me/dotfiles")).toBeUndefined();
    expect(personal.repos.find((r) => r.repo === "o/web")).toBeUndefined();
    const wShared = work.repos.find((r) => r.repo === "o/shared")!;
    const pShared = personal.repos.find((r) => r.repo === "o/shared")!;
    expect(wShared.byState).toEqual([{ state: "needs_answers", count: 1 }, { state: "building", count: 1 }]);
    expect(wShared).toMatchObject({ jobs: 2, open: 2, openQuestions: 2, status: "needs_you" });
    expect(pShared.byState).toEqual([{ state: "awaiting_approval", count: 1 }, { state: "done", count: 1 }]);
    expect(pShared).toMatchObject({ jobs: 2, open: 1, openQuestions: 1 });
    expect(work.lane).toBe("work");
    expect(personal.lane).toBe("personal");
  });

  it("lists active repos only, newest activity first, with per-state counts in lifecycle order", () => {
    expect(work.repos.map((r) => r.repo)).toEqual(["o/shared", "o/web"]);
    expect(work.repos[1].byState).toEqual([
      { state: "awaiting_approval", count: 1 }, { state: "running", count: 1 }, { state: "building", count: 3 }, { state: "review", count: 1 },
    ]);
    expect(personal.repos.map((r) => r.repo)).toEqual(["me/dotfiles", "o/shared"]);
  });

  it("needs-you holds approvals, answers, helpmee and question flags and open owner questions, helpmee first", () => {
    expect(work.needsYou.map((j) => j.id)).toEqual(["w-help", "w-approve", "w-answers", "w-qflag", "w-ownerq"]);
    const by = Object.fromEntries(work.needsYou.map((j) => [j.id, j]));
    expect(by["w-help"]).toMatchObject({ action: "Help", reasons: ["HELPMEE"], repo: "o/web", state: "review" });
    expect(by["w-approve"]).toMatchObject({ action: "Approve or reject", reasons: ["awaiting approval"], title: "Dark mode" });
    expect(by["w-answers"]).toMatchObject({ action: "Answer", reasons: ["needs answers", "question flag", "2 open questions"] });
    expect(by["w-qflag"]).toMatchObject({ action: "Answer", reasons: ["question flag"] });
    expect(by["w-ownerq"]).toMatchObject({ action: "Answer", reasons: ["1 open question"] });
  });

  it("needs-you leaves out cleared flags, answered and non-owner questions, and closed jobs", () => {
    const ids = work.needsYou.map((j) => j.id);
    for (const id of ["w-cleared", "w-steven", "w-old-done", "w-old-failed", "w-build"]) expect(ids).not.toContain(id);
    expect(personal.needsYou.map((j) => j.id)).not.toContain("p-done");
  });

  it("totals count the whole lane, closed repos included", () => {
    expect(work.stats).toMatchObject({ total: 10, open: 8, needsYou: 5, running: 5, review: 1, helpmee: 1, devops: 1 });
    expect(work.stats.last7).toMatchObject({ done: 1, failed: 1 });
    expect(work.stats.passRate).toEqual({ rate: 1, passed: 1, total: 1 });
    expect(personal.stats).toMatchObject({ total: 3, open: 2, needsYou: 1, running: 0, review: 0, helpmee: 0 });
  });

  it("an empty lane has no repos, nothing that needs you and zero totals", () => {
    const d = buildDashboard([], "personal", NOW);
    expect(d).toMatchObject({ lane: "personal", repos: [], needsYou: [] });
    expect(d.stats).toMatchObject({ total: 0, open: 0, needsYou: 0, running: 0 });
  });
});

// AC step 1: 14-day series of the lane, oldest first, today last.
describe("buildDashboard series", () => {
  const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString();
  const p = (at: string, pr_url: string | null = null, text = "builder started on pc") => ({
    id: `p-${at}`, job_id: "x", at, actor: "device:pc", text, issue_url: null, pr_url, step: null, of: null,
  });
  const S: Job[] = [
    // started 5 days ago, still building today
    job({ id: "s-build", repo: "o/a", state: "building", progress: [p(day(5))], last_activity_at: day(0) }),
    // started 3 days ago, PR 2 days ago, done yesterday
    job({ id: "s-done", repo: "o/a", state: "done", pr_url: "https://gh/pr/9", progress: [p(day(3)), p(day(2), "https://gh/pr/9", "PR opened")], last_activity_at: day(1) }),
    // started 4 days ago, failed 2 days ago
    job({ id: "s-fail", repo: "o/b", state: "failed", progress: [p(day(4))], last_activity_at: day(2) }),
    // asked the owner a question 2 days ago, still open
    job({ id: "s-ask", repo: "o/b", state: "needs_answers", questions: [{ ...q("sq"), asked_at: day(2) }], last_activity_at: day(2) }),
    // in review since today, started 6 days ago
    job({ id: "s-review", repo: "o/a", state: "review", progress: [p(day(6))], last_activity_at: day(0) }),
    // the other lane never counts
    job({ id: "s-other", lane: "personal", repo: "o/a", state: "building", progress: [p(day(1))], last_activity_at: day(0) }),
  ];
  const d = buildDashboard(S, "work", NOW);
  const s = d.series;
  const at = (n: number) => s[s.length - 1 - n];

  it("has exactly 14 day entries, oldest first, today last", () => {
    expect(s).toHaveLength(14);
    expect(s.at(-1)!.day).toBe("2026-11-29");
    expect(s[0].day).toBe("2026-11-16");
    expect(s.map((x) => x.day)).toEqual([...s.map((x) => x.day)].sort());
  });

  it("today's entry matches the lane's jobs and the stats", () => {
    const t = s.at(-1)!;
    expect(t).toMatchObject({ open: d.stats.open, needsYou: d.stats.needsYou, running: d.stats.running, review: d.stats.review, done7: d.stats.last7.done });
    expect(t).toMatchObject({ open: 3, needsYou: 1, running: 1, review: 1, done: 0, failed: 0, prs: 0 });
    expect(t.passRate).toBe(d.stats.passRate.rate);
    expect(t.buildTimeMs).toBe(d.stats.buildTimeMs);
    expect(t.byState).toEqual({ building: 1, needs_answers: 1, review: 1 });
  });

  it("past days count open, done, failed and PRs on the day they happened", () => {
    expect(at(1)).toMatchObject({ open: 3, done: 1, failed: 0, prs: 0, done7: 1 });
    expect(at(2)).toMatchObject({ open: 4, done: 0, failed: 1, prs: 1, needsYou: 1 });
    expect(at(3)).toMatchObject({ open: 4, needsYou: 0 });
    expect(at(6)).toMatchObject({ open: 1 });
    expect(at(7)).toMatchObject({ open: 0, done: 0, failed: 0, prs: 0 });
    expect(at(1).byState).toMatchObject({ done: 1 });
    expect(at(1).passRate).toBe(1);
    expect(at(2).passRate).toBeNull();
  });

  it("per-repo activity counts each repo's dated events per day, this lane only", () => {
    expect(at(2).repos).toEqual({ "o/a": 1, "o/b": 2 });
    expect(at(5).repos).toEqual({ "o/a": 1 });
    expect(s.at(-1)!.repos).toEqual({ "o/a": 2 });
    expect(s[0].repos).toEqual({});
  });

  it("an empty lane has 14 zero days", () => {
    const e = buildDashboard([], "work", NOW).series;
    expect(e).toHaveLength(14);
    expect(e.every((x) => x.open === 0 && x.done === 0 && x.passRate === null && x.buildTimeMs === null)).toBe(true);
  });
});
