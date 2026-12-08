process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
function stubHub(handler: (c: Call) => Response | Promise<Response> = () => Response.json({ id: "j1", state: "draft" })) {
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
const good = { lane: "personal", repo: "milosanokklis-debug/personal-planner", title: "Add dark mode", description: "Add a dark mode toggle", idempotency_key: "coding-form-1" };

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("POST /api/ops/coding", () => {
  it("AC-2.1 creates a v3 draft in the chosen lane", async () => {
    stubHub();
    const { POST } = await import("@/app/api/ops/coding/route");
    const res = await POST(req("POST", "/api/ops/coding", good));
    expect(res.status).toBe(201);
    expect(calls).toEqual([{
      method: "POST", url: "https://hub.test/v1/jobs",
      body: { lane: "personal", repo: good.repo, path: ".", title: good.title, prompt: good.description, idempotency_key: "coding-form-1", flow: "v3" },
    }]);
  });

  it("v3.58 an empty repo creates the draft without a repo: the Qualifier picks it", async () => {
    stubHub();
    const { POST } = await import("@/app/api/ops/coding/route");
    expect((await POST(req("POST", "/api/ops/coding", { ...good, repo: "" }))).status).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0].body).not.toHaveProperty("repo");
  });

  it.each([
    { ...good, lane: "home" },
    { ...good, repo: 42 },
    { ...good, repo: `o/${"r".repeat(200)}` },
    { ...good, title: "  " },
    { ...good, description: undefined },
    { ...good, idempotency_key: undefined },
  ])("AC-2.1 bad body %j gets 400 and no hub call", async (b) => {
    stubHub();
    const { POST } = await import("@/app/api/ops/coding/route");
    expect((await POST(req("POST", "/api/ops/coding", b))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("POST /api/ops/jobs/:id/submit", () => {
  it("AC-2.2 sends submit to the hub", async () => {
    stubHub();
    const { POST } = await import("@/app/api/ops/jobs/[id]/submit/route");
    const res = await POST(req("POST", "/api/ops/jobs/j1/submit", {}), ctx("j1"));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/jobs/j1/submit", body: undefined }]);
  });
});

describe("approve and reject", () => {
  it("AC-2.3 approve passes the optional note", async () => {
    stubHub();
    const { POST } = await import("@/app/api/ops/jobs/[id]/approve/route");
    expect((await POST(req("POST", "/api/ops/jobs/j1/approve", { note: "go" }), ctx("j1"))).status).toBe(200);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/jobs/j1/approve", body: { note: "go" } }]);
    await POST(req("POST", "/api/ops/jobs/j1/approve", {}), ctx("j1"));
    expect(calls).toHaveLength(2);
    expect(calls[1].url).toBe("https://hub.test/v1/jobs/j1/approve");
  });

  it("AC-2.3 reject needs a note", async () => {
    stubHub();
    const { POST } = await import("@/app/api/ops/jobs/[id]/reject/route");
    expect((await POST(req("POST", "/api/ops/jobs/j1/reject", {}), ctx("j1"))).status).toBe(400);
    expect(calls).toHaveLength(0);
    expect((await POST(req("POST", "/api/ops/jobs/j1/reject", { note: "too big" }), ctx("j1"))).status).toBe(200);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/jobs/j1/reject", body: { note: "too big" } }]);
  });

  it("AC-2.3 a hub 422 passes through", async () => {
    stubHub(() => Response.json({ error: "invalid_state", detail: "x" }, { status: 422 }));
    const { POST } = await import("@/app/api/ops/jobs/[id]/approve/route");
    expect((await POST(req("POST", "/api/ops/jobs/j1/approve", {}), ctx("j1"))).status).toBe(422);
  });
});

describe("guards", () => {
  it("AC-2.4 a foreign Origin gets 403 and no session gets 401, with no hub call", async () => {
    stubHub();
    const routes = [
      [await import("@/app/api/ops/coding/route"), "/api/ops/coding", good],
      [await import("@/app/api/ops/jobs/[id]/submit/route"), "/api/ops/jobs/j1/submit", {}],
      [await import("@/app/api/ops/jobs/[id]/approve/route"), "/api/ops/jobs/j1/approve", {}],
      [await import("@/app/api/ops/jobs/[id]/reject/route"), "/api/ops/jobs/j1/reject", { note: "n" }],
    ] as const;
    for (const [mod, path, body] of routes) {
      expect((await mod.POST(req("POST", path, body, "https://evil.test"), ctx("j1"))).status).toBe(403);
      h.user = null;
      expect((await mod.POST(req("POST", path, body), ctx("j1"))).status).toBe(401);
      h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
    }
    expect(calls).toHaveLength(0);
  });
});
