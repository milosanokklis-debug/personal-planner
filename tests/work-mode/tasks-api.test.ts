process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { getDb, migrate } from "@/lib/db";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret", LOCAL_USER_EMAIL: "owner@x.test" };
const TASK = { id: "t1", source: "canvas", source_id: "c1", lane: "personal", kind: "homework", title: "Essay", url: null, due_at: null, estimate_min: null, status: "open", important: false, meta: {} };
const soon = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let hub: { status: number; error: string } | null = null;
let proposal: Record<string, unknown>;

beforeAll(() => {
  const db = getDb();
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("owner", "sub-owner", "owner@x.test");
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = { id: "owner", email: "owner@x.test", name: null, picture: null };
  calls = [];
  hub = null;
  proposal = { id: "p1", kind: "move", title: "Standup", detail: {}, state: "pending", created_at: soon(0), created_by: "device:pc", decided_at: null, decided_by: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body });
    if (hub) return Response.json({ error: hub.error, detail: "secret detail" }, { status: hub.status });
    if (url.pathname === "/v1/tasks/t1") return Response.json({ ...TASK, ...body });
    if (url.pathname === `/v1/proposals/${proposal.id}/decide`) return Response.json({ ...proposal, state: body.decision === "approve" ? "approved" : "rejected" });
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string, path: string, body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
const patch = async (body: unknown, origin?: string) =>
  (await import("@/app/api/ops/tasks/[id]/route")).PATCH(req("PATCH", "/api/ops/tasks/t1", body, origin), ctx("t1"));
const decide = async (decision: string, origin?: string, id = "p1") =>
  (await import("@/app/api/ops/proposals/[id]/decide/route")).POST(req("POST", `/api/ops/proposals/${id}/decide`, { decision }, origin), ctx(id));

describe("PATCH /api/ops/tasks/[id] (Done, Dismiss)", () => {
  it.each(["done", "dropped"])("{status:%s} reaches the hub and returns 200", async (status) => {
    const res = await patch({ status });
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe(status);
    expect(calls).toEqual([{ method: "PATCH", path: "/v1/tasks/t1", body: { status } }]);
  });

  it("a bad origin is 403 with no hub call", async () => {
    expect((await patch({ status: "done" }, "https://evil.example.com")).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("no user is 401 with no hub call", async () => {
    h.user = null;
    expect((await patch({ status: "done" })).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("a hub 500 maps to 502 with the error name only", async () => {
    hub = { status: 500, error: "internal" };
    const res = await patch({ status: "done" });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: "internal" });
  });
});

describe("POST /api/ops/proposals/[id]/decide (Approve, Reject)", () => {
  it("approve returns the proposal with applied (manual: not applicable)", async () => {
    const res = await decide("approve");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "p1", state: "approved", applied: "manual" });
    expect(calls).toEqual([{ method: "POST", path: "/v1/proposals/p1/decide", body: { decision: "approve" } }]);
  });

  it("approve of a timed add with no Google account linked returns applied pending", async () => {
    proposal = { ...proposal, id: "p2", kind: "add", detail: { start_at: soon(24), end_at: soon(25) } };
    const res = await decide("approve", ORIGIN, "p2");
    expect(await res.json()).toMatchObject({ state: "approved", applied: "pending" });
  });

  it("reject returns applied none", async () => {
    const res = await decide("reject");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ state: "rejected", applied: "none" });
  });

  it("the hub's already_decided is passed through as 409", async () => {
    hub = { status: 409, error: "already_decided" };
    const res = await decide("approve");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "already_decided" });
  });

  it("a bad origin is 403 and no user is 401, with no hub call", async () => {
    expect((await decide("approve", "https://evil.example.com")).status).toBe(403);
    h.user = null;
    expect((await decide("approve")).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
