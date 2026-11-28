process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, Task } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "SECRET PROMPT", idempotency_key: "k", state: "building",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: new Date().toISOString(), ...over,
});
const task = (over: Partial<Task>): Task => ({
  id: "t", source: "manual", source_id: "s", lane: "personal", kind: "personal", title: "T", url: null, due_at: null,
  estimate_min: null, status: "open", important: false, meta: {}, ...over,
});

let status: Record<string, number> = {};
let paths: string[] = [];
const JOBS = [
  job({ id: "j1", repo: "o/a", pr_url: "https://github.com/o/a/pull/1", questions: [{ id: "q1", job_id: "j1", text: "Which?", answer: null, asked_at: "2026-11-27T00:00:00Z", answered_at: null, audience: "owner" }] }),
  job({ id: "j2", repo: "o/b", lane: "personal", state: "done", pr_url: "javascript:alert(1)" }),
];
const TASKS: Record<string, Task[]> = {
  open: [task({ id: "p1", lane: "personal", title: "Essay" }), task({ id: "w1", lane: "work", title: "Standup notes" })],
  in_progress: [], done: [task({ id: "p2", lane: "personal", status: "done" })], dropped: [],
};

beforeAll(async () => {
  const { getDb, migrate } = await import("@/lib/db");
  migrate(getDb());
});
beforeEach(async () => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  status = {};
  paths = [];
  (await import("@/lib/ops/work-mode")).resetWorkModeCache();
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    paths.push(url.pathname);
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    const key = url.pathname.replace("/v1/", "");
    if (status[key]) return ok({ error: "boom", detail: "" }, status[key]);
    if (key === "jobs") return ok(JOBS);
    if (key === "tasks") return ok(TASKS[url.searchParams.get("status") ?? "open"]);
    if (key === "events") return ok([{ id: 1, at: new Date().toISOString(), actor: "hub", type: "task.progress", subject_id: "p2", data: { answer: "done" } }]);
    if (key === "usage") return ok([{ lane: "work", state: "near_limit", set_at: "2026-11-27T00:00:00Z", expires_at: null }]);
    return ok({ error: "not_found", detail: "" }, 404);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});
const get = (q = "") => new Request(`${ORIGIN}/api/ops/work-mode${q}`);

describe("GET /api/ops/work-mode", () => {
  it("returns every block with stats; job prompts never reach the browser and bad links are dropped", async () => {
    const { GET } = await import("@/app/api/ops/work-mode/route");
    const res = await GET(get());
    expect(res.status).toBe(200);
    const text = await res.clone().text();
    expect(text).not.toContain("SECRET PROMPT");
    expect(text).not.toContain("javascript:");
    const v = await res.json();
    expect(v.failed).toEqual({});
    expect(v.stats).toMatchObject({ openJobs: 1, openPrs: 1, pendingQuestions: 1, doneThisWeek: 1 });
    expect(v.projects.map((p: { repo: string }) => p.repo).sort()).toEqual(["o/a", "o/b"]);
    expect(v.questions).toEqual([expect.objectContaining({ id: "q1", repo: "o/a", text: "Which?" })]);
    expect(v.usage.current).toEqual([expect.objectContaining({ lane: "work", state: "near_limit" })]);
    expect(v.activity).toHaveLength(84);
    expect(v.ops).toMatchObject({ byState: [{ key: "building", count: 1 }, { key: "done", count: 1 }], passRate: { passed: 1, total: 1 }, devops: 0, helpmee: 0 });
  });

  it("the job statistics are null when the jobs call fails", async () => {
    status = { jobs: 503 };
    const { GET } = await import("@/app/api/ops/work-mode/route");
    const v = await (await GET(get())).json();
    expect(v.ops).toBeNull();
    expect(v.failed.jobs).toBeDefined();
  });

  it("a failing hub call gives a null block and the reason, still 200", async () => {
    status = { tasks: 500, usage: 503 };
    const { GET } = await import("@/app/api/ops/work-mode/route");
    const res = await GET(get());
    expect(res.status).toBe(200);
    const v = await res.json();
    expect(v.tasks).toBeNull();
    expect(v.deadlines).toBeNull();
    expect(v.stats.dueIn7).toBeNull();
    expect(v.usage.current).toBeNull();
    expect(Object.keys(v.failed).sort()).toEqual(["tasks", "usage"]);
    expect(v.jobs).toHaveLength(2);
    expect(v.activity).not.toBeNull();
  });

  it("the lane filter keeps only that lane's tasks; jobs stay (they are the coding projects)", async () => {
    const { GET } = await import("@/app/api/ops/work-mode/route");
    const v = await (await GET(get("?lane=personal"))).json();
    expect(v.lane).toBe("personal");
    expect(v.tasks.map((t: { id: string }) => t.id)).toEqual(["p1"]);
    expect(v.jobs).toHaveLength(2);
    const w = await (await GET(get("?lane=work"))).json();
    expect(w.tasks.map((t: { id: string }) => t.id)).toEqual(["w1"]);
    expect(w.stats.doneThisWeek).toBe(0);
  });

  it("caches the hub round for 30 s", async () => {
    const { GET } = await import("@/app/api/ops/work-mode/route");
    await GET(get());
    const n = paths.length;
    await GET(get("?lane=work"));
    expect(paths.length).toBe(n);
  });

  it("401 without a user", async () => {
    h.user = null;
    const { GET } = await import("@/app/api/ops/work-mode/route");
    expect((await GET(get())).status).toBe(401);
  });
});
