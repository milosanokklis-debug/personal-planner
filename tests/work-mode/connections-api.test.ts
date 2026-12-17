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
const user = (id: string) => ({ id, email: `${id}@x.test`, name: null, picture: null });
const ROW = {
  device_id: "d-1", device_name: "zeepo", lane: "personal", name: "claude.ai Figma", kind: "claude_ai_connector", state: "expired",
  detail: null, last_error: "needs authentication", checked_at: "2026-12-16T10:00:00Z", changed_at: "2026-12-16T09:00:00Z",
  fix: { text: "On zeepo, reconnect Figma", owner_only: true, url: "https://claude.ai/settings/connectors" },
};

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let status = 200;

beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = user("owner");
  calls = [];
  status = 200;
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    calls.push({ method: init?.method ?? "GET", path: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (status !== 200) return Response.json({ error: "wrong_lane", detail: "secret detail" }, { status });
    if (url.pathname === "/v1/connections") return Response.json([ROW]);
    if (url.pathname === "/v1/connections/test") return Response.json({ queued: ["zeepo"], skipped: [] });
    if (url.pathname.endsWith("/helpmee")) return Response.json({ ok: true, queued: true });
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const list = () => import("@/app/api/ops/connections/route");
const test = () => import("@/app/api/ops/connections/test/route");
const helpmee = () => import("@/app/api/ops/connections/helpmee/route");
const post = (path: string, body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/connections${path}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

describe("/api/ops/connections", () => {
  it("GET returns every lane's connections from the hub", async () => {
    const res = await (await list()).GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([ROW]);
    expect(calls).toEqual([{ method: "GET", path: "/v1/connections", body: undefined }]);
  });

  it("GET without a session is 401 with no hub call", async () => {
    h.user = null;
    expect((await (await list()).GET()).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("the owner's re-test posts {lane, device} to the hub", async () => {
    const res = await (await test()).POST(post("/test", { lane: "personal", device: "d-1" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ queued: ["zeepo"], skipped: [] });
    expect(calls).toEqual([{ method: "POST", path: "/v1/connections/test", body: { lane: "personal", device: "d-1" } }]);
  });

  it("re-test all lanes' devices: {lane} only", async () => {
    await (await test()).POST(post("/test", { lane: "work" }));
    expect(calls[0].body).toEqual({ lane: "work" });
  });

  it("the owner's Ask me posts the connection's helpmee", async () => {
    const res = await (await helpmee()).POST(post("/helpmee", { device: "d-1", name: "claude.ai Figma" }));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "POST", path: "/v1/connections/d-1/claude.ai%20Figma/helpmee", body: undefined }]);
  });

  it("a non-owner's POST is 403 owner_only with no hub call", async () => {
    h.user = user("guest");
    for (const r of [(await test()).POST(post("/test", { lane: "personal" })), (await helpmee()).POST(post("/helpmee", { device: "d-1", name: "x" }))]) {
      const res = await r;
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "owner_only" });
    }
    expect(calls).toHaveLength(0);
  });

  it("a cross-origin POST is 403 with no hub call", async () => {
    expect((await (await test()).POST(post("/test", { lane: "personal" }, "https://evil.example"))).status).toBe(403);
    expect((await (await helpmee()).POST(post("/helpmee", { device: "d-1", name: "x" }, "https://evil.example"))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a bad body is 400 with no hub call", async () => {
    for (const r of [
      (await test()).POST(post("/test", { lane: "nope" })),
      (await test()).POST(post("/test", { lane: "personal", device: 5 })),
      (await helpmee()).POST(post("/helpmee", { device: "d-1" })),
    ]) expect((await r).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("a hub refusal passes through by name only", async () => {
    status = 409;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await (await helpmee()).POST(post("/helpmee", { device: "zeepo", name: "x" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "wrong_lane" });
  });
});
