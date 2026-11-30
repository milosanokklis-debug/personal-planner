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
