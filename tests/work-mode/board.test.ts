import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, ProjectSummary } from "@ops-hub/client";
import { projectRows } from "@/lib/ops/work-mode-stats";
import { buildBoard, jobView, liveJobs, loadLaneBoard } from "@/lib/ops/work-mode-board";

const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const at = (min: number) => new Date(Date.parse("2026-11-29T12:00:00Z") - min * 60_000).toISOString();
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: at(10), ...over,
});
const q = (id: string, jobId: string, answer: string | null = null, audience: "owner" | "steven" = "owner") => ({
  id, job_id: jobId, text: `question ${id}`, answer, asked_at: at(30), answered_at: answer ? at(5) : null, audience,
});
const flag = (kind: "question" | "helpmee" | "stalled" | "devops", cleared = false) => ({
  id: `f-${kind}`, job_id: "x", kind, reason: `${kind} reason`, set_by: "device:pc", set_at: at(20), cleared_at: cleared ? at(1) : null, cleared_by: null,
});

// One repo in both lanes, plus a repo only in the personal lane.
const JOBS: Job[] = [
  job({ id: "w1", repo: "o/shared", state: "needs_answers", last_activity_at: at(5), questions: [q("qw1", "w1")], flags: [flag("question"), flag("stalled", true)] }),
  job({ id: "w2", repo: "o/shared", state: "building", last_activity_at: at(50) }),
  job({ id: "w3", repo: "o/web", state: "done", last_activity_at: at(500) }),
  job({ id: "p1", lane: "personal", repo: "o/shared", state: "awaiting_approval", last_activity_at: at(1), questions: [q("qp1", "p1"), q("qp2", "p1")] }),
  job({ id: "p2", lane: "personal", repo: "me/dots", state: "draft", last_activity_at: at(2) }),
];

describe("projectRows with a lane", () => {
  it("sets agent on each board job", () => {
    const board = buildBoard([job({ id: "a1", agent: "ui-builder" }), job({ id: "a2" })], "work", [], null);
    expect(board.repos[0].jobs.map((x) => [x.id, x.agent]).sort()).toEqual([["a1", "ui-builder"], ["a2", null]]);
  });

  it("AC-3.1 counts only the lane's jobs and leaves out other lanes' repos", () => {
    const rows = projectRows(JOBS, "work");
    expect(rows.map((r) => r.repo)).toEqual(["o/shared", "o/web"]);
    const shared = rows.find((r) => r.repo === "o/shared")!;
    expect(shared.jobs).toBe(2);
    expect(shared.openQuestions).toBe(1);
    expect(shared.lane).toBe("work");
    expect(shared.byState).toEqual({ needs_answers: 1, building: 1 });
  });

  it("AC-3.1 without a lane it still groups every job", () => {
    const shared = projectRows(JOBS).find((r) => r.repo === "o/shared")!;
    expect(shared.jobs).toBe(3);
    expect(shared.openQuestions).toBe(3);
  });
});

const PROJ = (id: string, lane: "work" | "personal", min: number): ProjectSummary => ({
  id, lane, title: `Project ${id}`, state: "active", drive: "plan", doc_version: 1, updated_at: at(min), change_seq: 0,
  sections: { total: 3, done: 1, failed: 0, active: 1, ready: 1, blocked: 0, skipped: 0 },
});

describe("lane board", () => {
  it("step 4: the board's projects are the lane's only, newest first, with done/total", () => {
    const board = buildBoard([], "work", [PROJ("old", "work", 90), PROJ("mine", "personal", 1), PROJ("new", "work", 5)], null);
    expect(board.projects).toEqual([
      { id: "new", title: "Project new", state: "active", drive: "plan", label: null, done: 1, total: 3, unit: "sections" },
      { id: "old", title: "Project old", state: "active", drive: "plan", label: null, done: 1, total: 3, unit: "sections" },
    ]);
  });

  it("26666eca: a project's counter is its job counter (v3.90): every non-plan job and those done, sections on an older hub", () => {
    const counted = (jobs?: { total: number; done: number }) => buildBoard([], "work", [{ ...PROJ("p", "work", 1), ...(jobs ? { jobs } : {}) }], null).projects[0];
    expect(counted({ total: 3, done: 1 })).toMatchObject({ done: 1, total: 3, unit: "jobs" });
    expect(counted({ total: 4, done: 1 })).toMatchObject({ done: 1, total: 4, unit: "jobs" });
    expect(counted()).toMatchObject({ done: 1, total: 3, unit: "sections" });
  });

  it("AC-3.2 lists the lane's repos, newest first, each with its status, questions and jobs", () => {
    const board = buildBoard(JOBS, "personal", [], null);
    expect(board.lane).toBe("personal");
    expect(board.repos.map((r) => r.repo)).toEqual(["o/shared", "me/dots"]);
    const shared = board.repos[0];
    expect(shared.status).toBe("needs_you");
    expect(shared.openQuestions).toBe(2);
    expect(shared.jobs.map((j) => j.id)).toEqual(["p1"]);
    expect(shared.jobs[0]).toMatchObject({ id: "p1", title: "T", state: "awaiting_approval", openQuestions: 2, flags: [] });
    expect(board.repos[1]).toMatchObject({ repo: "me/dots", status: "idle", openQuestions: 0 });
  });

  it("AC-3.2 a job lists only its active flags and jobs inside a repo are newest first", () => {
    const board = buildBoard(JOBS, "work", [], null);
    const shared = board.repos.find((r) => r.repo === "o/shared")!;
    expect(shared.jobs.map((j) => j.id)).toEqual(["w1", "w2"]);
    expect(shared.jobs[0].flags).toEqual(["question"]);
    expect(board.repos.find((r) => r.repo === "o/web")!.status).toBe("done");
  });

  describe("loading from the hub", () => {
    let calls = 0;
    let jobReads = 0;
    let fail: number | null = null;
    beforeEach(() => {
      Object.assign(process.env, ENV);
      calls = 0;
      jobReads = 0;
      fail = null;
      vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
        const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
        calls++;
        if (url.pathname === "/v1/changes") return Response.json({ seq: 7, changed: url.searchParams.get("since") !== "7" });
        if (url.pathname === "/v1/jobs") jobReads++;
        if (fail) return new Response(JSON.stringify({ error: "boom", detail: "" }), { status: fail, headers: { "content-type": "application/json" } });
        if (url.pathname === "/v1/jobs") return Response.json(JOBS);
        if (url.pathname === "/v1/projects") return Response.json(url.searchParams.get("lane") === "work" ? [PROJ("pw", "work", 5)] : []);
        return Response.json({ error: "not_found", detail: "" }, { status: 404 });
      }));
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      for (const k of Object.keys(ENV)) delete process.env[k];
    });

    it("AC-3.2 loads the lane board through the shared /changes-gated jobs read: no hub change, no second jobs list", async () => {
      const a = await loadLaneBoard("work", null);
      const b = await loadLaneBoard("work", null);
      expect(a.ok && a.value.repos.map((r) => r.repo)).toEqual(["o/shared", "o/web"]);
      expect(a.ok && a.value.projects.map((p) => p.id)).toEqual(["pw"]);
      expect(b.ok && b.value.repos.map((r) => r.repo)).toEqual(["o/shared", "o/web"]);
      expect(jobReads).toBe(1);
    });

    it("the hub board has only hub-lane jobs", async () => {
      const hubJobs = [...JOBS, job({ id: "h1", lane: "hub", repo: "o/hubbed" })];
      vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
        const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
        return Response.json(url.pathname === "/v1/jobs" ? hubJobs : []);
      }));
      const r = await loadLaneBoard("hub", null);
      expect(r.ok && r.value.repos.flatMap((x) => x.jobs.map((j) => j.id))).toEqual(["h1"]);
    });

    it("AC-3.3 a hub failure is a result, never a throw", async () => {
      fail = 500;
      await expect(loadLaneBoard("work", null)).resolves.toMatchObject({ ok: false, reason: "hub_error" });
      delete process.env.OPS_HUB_URL;
      await expect(loadLaneBoard("personal", null)).resolves.toEqual({ ok: false, reason: "not_configured" });
    });
  });
});

describe("job view", () => {
  const full = job({
    id: "j9", repo: "o/api", title: "Rate limits", state: "awaiting_approval", brief: "Adds limits", note: null,
    pr_url: "https://github.com/o/api/pull/3",
    progress: [
      { id: "a", job_id: "j9", at: at(30), actor: "qualifier", text: "Read the repo", issue_url: "javascript:alert(1)", pr_url: null, step: 1, of: 3 },
      { id: "b", job_id: "j9", at: at(10), actor: "qualifier", text: "Wrote the brief", issue_url: "https://github.com/o/api/issues/4", pr_url: null, step: 2, of: 3 },
    ],
    flags: [flag("helpmee"), flag("devops", true)],
    questions: [q("old", "j9", "yes"), q("open1", "j9", null, "steven")],
  });

  it("AC-3.4 has the state, progress newest first, safe links, active flags and open questions first", () => {
    const v = jobView(full);
    expect(v).toMatchObject({ id: "j9", lane: "work", repo: "o/api", title: "Rate limits", state: "awaiting_approval", brief: "Adds limits" });
    expect(v.progress.map((p) => p.text)).toEqual(["Wrote the brief", "Read the repo"]);
    expect(v.progress[0].issueUrl).toBe("https://github.com/o/api/issues/4");
    expect(v.progress[1].issueUrl).toBeNull();
    expect(v.prUrls).toEqual(["https://github.com/o/api/pull/3"]);
    expect(v.step).toEqual({ step: 2, of: 3 });
    expect(v.flags).toEqual([{ kind: "helpmee", reason: "helpmee reason", setAt: at(20) }]);
    expect(v.questions.map((x) => x.id)).toEqual(["open1", "old"]);
    expect(v.questions[0]).toMatchObject({ audience: "steven", answer: null });
  });

  it("AC-3.4 a javascript: PR link is dropped", () => {
    expect(jobView(job({ pr_url: "javascript:alert(1)" })).prUrls).toEqual([]);
  });

  it("has every PR of the job once, and its priority (null from an older hub)", () => {
    const v = jobView(job({ pr_url: "https://x.test/pull/1", pr_urls: ["https://x.test/pull/1", "https://y.test/pull/2", "javascript:alert(1)"], priority: 0 }));
    expect(v.prUrls).toEqual(["https://x.test/pull/1", "https://y.test/pull/2"]);
    expect(v.priority).toBe(0);
    expect(jobView(job({})).priority).toBeNull();
  });

  it("AC-3.4 offers only the actions the state allows", () => {
    expect(jobView(job({ state: "draft" })).actions).toEqual({ submit: true, approve: false, reject: false, cancel: true });
    expect(jobView(job({ state: "awaiting_approval" })).actions).toEqual({ submit: false, approve: true, reject: true, cancel: true });
    expect(jobView(job({ state: "building" })).actions).toEqual({ submit: false, approve: false, reject: false, cancel: true });
    expect(jobView({ ...job({}), state: "cancelled" }).actions.cancel).toBe(false);
    for (const state of ["done", "failed", "dead"] as const) {
      expect(jobView(job({ state })).actions).toEqual({ submit: false, approve: false, reject: false, cancel: false });
    }
  });

  it("v3.62 approve shows in qualifying and needs_answers once a handoff is stored; reject stays awaiting_approval only", () => {
    for (const state of ["qualifying", "needs_answers"] as const) {
      expect(jobView(job({ state, handoff: "# H" })).actions, state).toEqual({ submit: false, approve: true, reject: false, cancel: true });
      expect(jobView(job({ state, handoff: null })).actions.approve, state).toBe(false);
    }
  });
});

describe("liveJobs", () => {
  it("lists open jobs newest first with their repos, and leaves out closed ones", () => {
    const board = buildBoard([
      job({ id: "b1", repo: "acme/api", related_repos: ["acme/web"], state: "building", last_activity_at: at(60) }),
      job({ id: "d1", repo: "acme/web", state: "done", last_activity_at: at(1) }),
      job({ id: "n1", repo: "acme/web", state: "needs_answers", last_activity_at: at(5) }),
    ], "work", [], null);
    const live = liveJobs(board);
    expect(live.map((x) => x.id)).toEqual(["n1", "b1"]);
    expect(live[1].repo).toBe("acme/api");
    expect(live[1].relatedRepos).toEqual(["acme/web"]);
    expect(live[0].relatedRepos).toEqual([]);
  });
});

describe("26666eca: newest created first", () => {
  it("live jobs and repo jobs are newest created first", () => {
    const created = (min: number) => ({ created_at: at(min) }) as Partial<Job>;
    const board = buildBoard([
      job({ id: "t1", repo: "acme/api", ...created(300), last_activity_at: at(1) }),
      job({ id: "t3", repo: "acme/api", ...created(100), last_activity_at: at(90) }),
      job({ id: "t2", repo: "acme/api", ...created(200), last_activity_at: at(50) }),
      job({ id: "t2b", repo: "acme/api", ...created(200), last_activity_at: at(50) }),
    ], "work", [], null);
    expect(board.repos[0].jobs.map((j) => j.id)).toEqual(["t3", "t2", "t2b", "t1"]);
    expect(liveJobs(board).map((j) => j.id)).toEqual(["t3", "t2", "t2b", "t1"]);
  });
});

describe("v3.58 jobs without a repo", () => {
  const LABEL = "repo: to be picked by the Qualifier";

  it("the board puts null and empty repos in one group labelled for the Qualifier, not threadable", () => {
    const jobs = [job({ id: "n1", repo: null, last_activity_at: at(1) }), job({ id: "n2", repo: "", last_activity_at: at(2) }), job({ id: "r1", repo: "o/r", last_activity_at: at(3) })];
    const board = buildBoard(jobs, "work", [], null);
    expect(board.repos.map((r) => r.repo)).toEqual([LABEL, "o/r"]);
    expect(board.repos[0].jobs.map((j) => [j.id, j.repo])).toEqual([["n1", LABEL], ["n2", LABEL]]);
    expect(projectRows(jobs, "work").find((r) => r.repo === LABEL)?.threadable).toBe(false);
  });

  it("the job view carries the label for an unset repo", () => {
    expect(jobView(job({ repo: null })).repo).toBe(LABEL);
    expect(jobView(job({ repo: "o/r" })).repo).toBe("o/r");
  });
});
