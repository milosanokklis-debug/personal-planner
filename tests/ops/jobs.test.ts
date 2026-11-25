process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, Question } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

const q = (over: Partial<Question>): Question => ({ id: "q", job_id: "j", text: "?", answer: null, asked_at: "2026-11-25T01:00:00.000Z", answered_at: null, ...over });
const job = (over: Partial<Job>): Job => ({
  id: "j", lane: "work", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "ready",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], ...over,
});

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
function stubHub(handler: (c: Call) => Response | Promise<Response>) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url;
    const c = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return handler(c);
  }));
}
const req = (method: string, path: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const good = { lane: "work", repo: "milosanokklis-debug/personal-planner", path: "src/lib", title: "Fix it", prompt: "Fix the bug", idempotency_key: "job-form-1" };

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("POST /api/ops/jobs", () => {
  it("AC-4.1 sends lane, repo, path, title, prompt and idempotency_key to the hub", async () => {
    stubHub((c) => Response.json(job({ id: "j1", ...(c.body as object) }), { status: 201 }));
    const { POST } = await import("@/app/api/ops/jobs/route");
    const res = await POST(req("POST", "/api/ops/jobs", good));
    expect(res.status).toBe(201);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/jobs", body: good }]);
    expect((await res.json()).id).toBe("j1");
  });

  it.each([
    { ...good, lane: "home" },
    { ...good, repo: "" },
    { ...good, path: undefined },
    { ...good, title: "  " },
    { ...good, prompt: undefined },
    { ...good, idempotency_key: "" },
  ])("AC-4.1 bad body %j gets 400 and no hub call", async (b) => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/jobs/route");
    const res = await POST(req("POST", "/api/ops/jobs", b));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("AC-4.1 a foreign Origin gets 403; no session gets 401; neither calls the hub", async () => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/jobs/route");
    expect((await POST(req("POST", "/api/ops/jobs", good, "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await POST(req("POST", "/api/ops/jobs", good))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe("GET /api/ops/jobs", () => {
  it("AC-4.2 returns the hub's jobs with their questions", async () => {
    const jobs = [job({ id: "j1", state: "questions", questions: [q({ id: "q1", job_id: "j1" })] }), job({ id: "j2", state: "running" })];
    stubHub(() => Response.json(jobs));
    const { GET } = await import("@/app/api/ops/jobs/route");
    const res = await GET(req("GET", "/api/ops/jobs", undefined, null));
    expect(res.status).toBe(200);
    expect((await res.json()).jobs).toEqual(jobs);
    expect(calls).toEqual([{ method: "GET", url: "https://hub.test/v1/jobs", body: undefined }]);
  });

  it("AC-4.2 the hub down answers 503 hub_unavailable", async () => {
    stubHub(() => Promise.reject(new TypeError("fetch failed")));
    const { GET } = await import("@/app/api/ops/jobs/route");
    const res = await GET(req("GET", "/api/ops/jobs", undefined, null));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "hub_unavailable" });
  });
});

describe("POST /api/ops/questions/:id/answer", () => {
  it("AC-4.3 sends the answer to the hub answer route", async () => {
    stubHub(() => Response.json(job({ id: "j1", state: "running" })));
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    const res = await POST(req("POST", "/api/ops/questions/q1/answer", { answer: "Use stdlib json" }), ctx("q1"));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/questions/q1/answer", body: { answer: "Use stdlib json" } }]);
  });

  it("AC-4.3 an already answered question comes back as 422", async () => {
    stubHub(() => Response.json({ error: "already_answered", detail: "question q1 was answered" }, { status: 422 }));
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    const res = await POST(req("POST", "/api/ops/questions/q1/answer", { answer: "again" }), ctx("q1"));
    expect(res.status).toBe(422);
  });

  it.each([{}, { answer: "   " }, { answer: 5 }])("AC-4.3 empty answer %j gets 400 and no hub call", async (b) => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    const res = await POST(req("POST", "/api/ops/questions/q1/answer", b), ctx("q1"));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("AC-4.3 a foreign Origin gets 403 and the hub is not called", async () => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/questions/[id]/answer/route");
    const res = await POST(req("POST", "/api/ops/questions/q1/answer", { answer: "x" }, "https://evil.test"), ctx("q1"));
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe("openQuestions", () => {
  it("AC-4.4 returns only questions whose answer is null, with their job", async () => {
    const { openQuestions } = await import("@/lib/ops/jobs");
    const open = openQuestions([
      job({ id: "j1", questions: [q({ id: "q1", job_id: "j1" }), q({ id: "q2", job_id: "j1", answer: "done", answered_at: "2026-11-25T02:00:00.000Z" })] }),
      job({ id: "j2", questions: [q({ id: "q3", job_id: "j2" })] }),
      job({ id: "j3" }),
    ]);
    expect(open.map((o) => [o.job.id, o.question.id])).toEqual([["j1", "q1"], ["j2", "q3"]]);
  });
});
