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
const SCHEDULE = { days: [], times: ["06:00", "12:00"] };
const ROW = {
  device_id: "d-1", device_name: "my-pc", agent: "email", version: 2, settings: { keywords: ["exam"] }, schedule: SCHEDULE, paused: false,
  changed_by: "person:owner@x.test", changed_at: "2026-12-18T10:00:00.000Z", note: null,
  status: { applied_version: 2, next_run_at: "2026-12-19T11:00:00.000Z", timer_state: "active", reported_at: "2026-12-18T10:01:00.000Z" },
  feed_health: { last_success_at: "2026-12-18T11:00:00.000Z", last_error_at: null, last_error: null }, run_request: null, last_run: null,
};

type Call = { method: string; path: string; body: unknown };
let calls: Call[] = [];
let reply: (path: string, method: string) => Response;

beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = user("owner");
  calls = [];
  reply = (path, method) => {
    if (path === "/v1/pc-agents") return Response.json([ROW]);
    if (path.startsWith("/v1/pc-agents/d-1/email/history")) return Response.json([ROW]);
    if (path === "/v1/pc-agents/d-1/email" && method === "PUT") return Response.json({ ...ROW, version: 3 });
    if (path === "/v1/pc-agents/d-1/email/revert") return Response.json({ ...ROW, version: 3, note: "revert to v1" });
    if (path === "/v1/pc-agents/d-1/email/run") return Response.json({ id: "rq-1", device_id: "d-1", agent: "email", state: "pending", created_by: "person:owner@x.test", created_at: "2026-12-18T10:00:00.000Z", claimed_at: null, finished_at: null, result: null });
    return Response.json({ error: "not_found", detail: "" }, { status: 404 });
  };
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    const method = init?.method ?? "GET";
    calls.push({ method, path: url.pathname + url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return reply(url.pathname, method);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const list = () => import("@/app/api/ops/timer-agents/route");
const one = () => import("@/app/api/ops/timer-agents/[device]/[agent]/route");
const params = (device = "d-1", agent = "email") => ({ params: Promise.resolve({ device, agent }) });
const req = (method: string, body?: unknown, origin = ORIGIN, query = "") =>
  new Request(`${ORIGIN}/api/ops/timer-agents/d-1/email${query}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const SAVE = { settings: { keywords: ["exam"] }, schedule: { days: ["mon"], times: ["07:15"] }, paused: false, base_version: 2 };

describe("/api/ops/timer-agents", () => {
  it("GET lists the timer agents from the hub", async () => {
    const res = await (await list()).GET(new Request(`${ORIGIN}/api/ops/timer-agents`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ agents: [ROW] });
    expect(calls).toEqual([{ method: "GET", path: "/v1/pc-agents", body: undefined }]);
  });

  it("a request without an owner session is 401, a non-owner 403, with no hub call", async () => {
    h.user = null;
    expect((await (await list()).GET(new Request(`${ORIGIN}/api/ops/timer-agents`))).status).toBe(401);
    expect((await (await one()).PUT(req("PUT", SAVE), params())).status).toBe(401);
    h.user = user("guest");
    expect((await (await list()).GET(new Request(`${ORIGIN}/api/ops/timer-agents`))).status).toBe(403);
    expect((await (await one()).POST(req("POST", { action: "run" }), params())).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a save passes settings, schedule, paused, base_version and note through to the hub's PUT", async () => {
    const res = await (await one()).PUT(req("PUT", { ...SAVE, note: "Mondays" }), params());
    expect(res.status).toBe(200);
    expect((await res.json()).version).toBe(3);
    expect(calls).toEqual([{ method: "PUT", path: "/v1/pc-agents/d-1/email", body: { ...SAVE, note: "Mondays" } }]);
  });

  it("a hub 422 answers 422 with the field it names; a stale base answers 409 version_conflict", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    reply = () => Response.json({ error: "invalid", detail: "schedule.times[0] must be HH:MM (24 h), each once", field: "schedule.times[0]" }, { status: 422 });
    const bad = await (await one()).PUT(req("PUT", SAVE), params());
    expect(bad.status).toBe(422);
    expect(await bad.json()).toMatchObject({ error: "invalid", field: "schedule.times[0]", detail: "schedule.times[0] must be HH:MM (24 h), each once" });
    reply = () => Response.json({ error: "version_conflict", detail: "the settings changed since you loaded them" }, { status: 409 });
    const stale = await (await one()).PUT(req("PUT", SAVE), params());
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: "version_conflict" });
  });

  it("history, revert and run reach their hub routes", async () => {
    const hist = await (await one()).GET(req("GET", undefined, ORIGIN, "?limit=5"), params());
    expect(hist.status).toBe(200);
    expect(await hist.json()).toEqual({ versions: [ROW] });
    const rev = await (await one()).POST(req("POST", { action: "revert", version: 1, base_version: 2 }), params());
    expect(rev.status).toBe(200);
    const run = await (await one()).POST(req("POST", { action: "run" }), params());
    expect(run.status).toBe(200);
    expect(calls).toEqual([
      { method: "GET", path: "/v1/pc-agents/d-1/email/history?limit=5", body: undefined },
      { method: "POST", path: "/v1/pc-agents/d-1/email/revert", body: { version: 1, base_version: 2 } },
      { method: "POST", path: "/v1/pc-agents/d-1/email/run", body: {} },
    ]);
  });

  it("a cross-origin write, an unknown agent or a bad body is refused with no hub call", async () => {
    expect((await (await one()).PUT(req("PUT", SAVE, "https://evil.example"), params())).status).toBe(403);
    expect((await (await one()).PUT(req("PUT", SAVE), params("d-1", "slides"))).status).toBe(400);
    expect((await (await one()).PUT(req("PUT", { ...SAVE, base_version: "2" }), params())).status).toBe(400);
    expect((await (await one()).PUT(req("PUT", { ...SAVE, settings: [] }), params())).status).toBe(400);
    expect((await (await one()).POST(req("POST", { action: "delete" }), params())).status).toBe(400);
    expect((await (await one()).POST(req("POST", { action: "revert", version: 0, base_version: 2 }), params())).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});
