process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

const task = (over: Partial<Task>): Task => ({
  id: "t", source: "canvas", source_id: "s", lane: "personal", kind: "homework", title: "T", url: null,
  due_at: null, estimate_min: null, status: "open", important: false, meta: {}, ...over,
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

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("groupTasks", () => {
  it("AC-3.1 groups per kind, each sorted by due_at with undated tasks last", async () => {
    const { groupTasks } = await import("@/lib/ops/tasks");
    const groups = groupTasks([
      task({ id: "e1", kind: "email", due_at: null, title: "no date" }),
      task({ id: "h2", kind: "homework", due_at: "2026-12-03T12:00:00.000Z" }),
      task({ id: "h1", kind: "homework", due_at: "2026-12-01T12:00:00.000Z" }),
      task({ id: "h0", kind: "homework", due_at: null }),
      task({ id: "e2", kind: "email", due_at: "2026-11-30T00:00:00.000Z" }),
      task({ id: "p1", kind: "personal", due_at: "2026-11-29T00:00:00.000Z" }),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["homework", "email", "personal"]);
    expect(groups[0].tasks.map((t) => t.id)).toEqual(["h1", "h2", "h0"]);
    expect(groups[1].tasks.map((t) => t.id)).toEqual(["e2", "e1"]);
    expect(groups[2].tasks.map((t) => t.id)).toEqual(["p1"]);
  });
});

describe("GET /api/ops/tasks", () => {
  it("AC-3.2 returns the open and in_progress tasks from the hub", async () => {
    stubHub((c) => {
      const s = new URL(c.url).searchParams.get("status");
      return Response.json(s === "open" ? [task({ id: "a" })] : s === "in_progress" ? [task({ id: "b", status: "in_progress" })] : []);
    });
    const { GET } = await import("@/app/api/ops/tasks/route");
    const res = await GET(req("GET", "/api/ops/tasks", undefined, null));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.tasks.map((t: Task) => t.id).sort()).toEqual(["a", "b"]);
    expect(calls.every((c) => c.method === "GET" && c.url.startsWith("https://hub.test/v1/tasks"))).toBe(true);
    expect(calls.map((c) => new URL(c.url).searchParams.get("status")).sort()).toEqual(["in_progress", "open"]);
  });

  it("AC-3.5 with the hub unavailable answers 503 hub_unavailable", async () => {
    stubHub(() => Promise.reject(new TypeError("fetch failed")));
    const { GET } = await import("@/app/api/ops/tasks/route");
    const res = await GET(req("GET", "/api/ops/tasks", undefined, null));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "hub_unavailable" });
  });
});

describe("PATCH /api/ops/tasks/:id", () => {
  it("AC-3.3 mark done sends exactly status done to the hub", async () => {
    stubHub((c) => Response.json(task({ id: "t9", status: "done", ...(c.body as object) })));
    const { PATCH } = await import("@/app/api/ops/tasks/[id]/route");
    const res = await PATCH(req("PATCH", "/api/ops/tasks/t9", { status: "done" }), ctx("t9"));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "PATCH", url: "https://hub.test/v1/tasks/t9", body: { status: "done" } }]);
  });

  it("AC-3.3 a new estimate sends exactly estimate_min", async () => {
    stubHub(() => Response.json(task({ id: "t9", estimate_min: 45 })));
    const { PATCH } = await import("@/app/api/ops/tasks/[id]/route");
    const res = await PATCH(req("PATCH", "/api/ops/tasks/t9", { estimate_min: 45 }), ctx("t9"));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "PATCH", url: "https://hub.test/v1/tasks/t9", body: { estimate_min: 45 } }]);
  });

  it.each([{ status: "finished" }, { estimate_min: -5 }, { estimate_min: 1.5 }, {}, { title: "x" }])(
    "AC-3.3 bad patch %j gets 400 and no hub call",
    async (b) => {
      stubHub(() => Response.json({}));
      const { PATCH } = await import("@/app/api/ops/tasks/[id]/route");
      const res = await PATCH(req("PATCH", "/api/ops/tasks/t9", b), ctx("t9"));
      expect(res.status).toBe(400);
      expect(calls).toHaveLength(0);
    },
  );
});

describe("POST /api/ops/tasks (manual task)", () => {
  it("AC-3.4 upserts a manual task with a fresh source_id and status open", async () => {
    stubHub((c) => Response.json({ id: "new", ...(c.body as object) }));
    const { POST } = await import("@/app/api/ops/tasks/route");
    const input = { title: "Call the bank", kind: "personal", lane: "personal", due_at: "2026-12-01T17:00:00.000Z", estimate_min: 30 };
    const r1 = await POST(req("POST", "/api/ops/tasks", input));
    const r2 = await POST(req("POST", "/api/ops/tasks", input));
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(calls).toHaveLength(2);
    expect(calls[0].method).toBe("POST");
    expect(calls[0].url).toBe("https://hub.test/v1/tasks/upsert");
    expect(calls[0].body).toMatchObject({ ...input, source: "manual", status: "open", important: false });
    const ids = calls.map((c) => (c.body as { source_id: string }).source_id);
    expect(ids[0]).toMatch(/\S{8,}/);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it.each([
    { kind: "personal", lane: "personal" },
    { title: "  ", kind: "personal", lane: "personal" },
    { title: "x", kind: "chores", lane: "personal" },
    { title: "x", kind: "personal", lane: "home" },
    { title: "x", kind: "personal", lane: "personal", due_at: "tomorrow" },
    { title: "x", kind: "personal", lane: "personal", estimate_min: 0.5 },
  ])("AC-3.4 bad input %j gets 400 and no hub call", async (b) => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/tasks/route");
    const res = await POST(req("POST", "/api/ops/tasks", b));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("tasks routes guard (AC-3.6)", () => {
  it("AC-3.6 a foreign Origin gets 403 and the hub is not called", async () => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/tasks/route");
    const { PATCH } = await import("@/app/api/ops/tasks/[id]/route");
    expect((await POST(req("POST", "/api/ops/tasks", { title: "x", kind: "personal", lane: "personal" }, "https://evil.test"))).status).toBe(403);
    expect((await PATCH(req("PATCH", "/api/ops/tasks/t1", { status: "done" }, "https://evil.test"), ctx("t1"))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("AC-3.6 no session gets 401 and the hub is not called", async () => {
    h.user = null;
    stubHub(() => Response.json([]));
    const { GET, POST } = await import("@/app/api/ops/tasks/route");
    const { PATCH } = await import("@/app/api/ops/tasks/[id]/route");
    expect((await GET(req("GET", "/api/ops/tasks", undefined, null))).status).toBe(401);
    expect((await POST(req("POST", "/api/ops/tasks", { title: "x", kind: "personal", lane: "personal" }))).status).toBe(401);
    expect((await PATCH(req("PATCH", "/api/ops/tasks/t1", { status: "done" }), ctx("t1"))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
