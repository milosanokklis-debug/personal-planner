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

const LOGIN_ROW = { id: "r1", device_id: "d-1", agent: "canvas", action: "login", label: "school2", state: "pending", created_by: "person:o", created_at: "2026-12-19T10:00:00Z", claimed_at: null, finished_at: null, result: null };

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
    if (url.pathname.startsWith("/v1/claude-logins")) return Response.json({ id: "l1", state: "waiting" });
    if (url.pathname.startsWith("/v1/credentials")) return Response.json({ id: "c1", state: "waiting" });
    if (url.pathname.endsWith("/canvas/login")) return Response.json(LOGIN_ROW);
    if (url.pathname.startsWith("/v1/pc-agents/requests/")) return Response.json({ ...LOGIN_ROW, state: "done", result: { ok: true, note: "signed in" } });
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
const canvasLogin = () => import("@/app/api/ops/connections/canvas-login/route");
const getReq = (query: string, origin = ORIGIN) => new Request(`${ORIGIN}/api/ops/connections/canvas-login${query}`, { headers: { origin } });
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
    expect(calls).toEqual([{ method: "POST", path: "/v1/connections/d-1/claude.ai%20Figma/helpmee", body: {} }]);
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

describe("/api/ops/connections/credential (hub v3.110)", () => {
  const credential = () => import("@/app/api/ops/connections/credential/route");
  const SEALED = `B${"QUJD".repeat(40)}`;
  const send = async (body: unknown, origin = ORIGIN) => (await credential()).POST(post("/credential", body, origin));

  it("the owner starts one, reads it, sends the sealed text and cancels", async () => {
    for (const b of [{ device: "d-1", name: "planner-access" }, { id: "c1", sealed: SEALED }, { id: "c1", cancel: true }]) expect((await send(b)).status).toBe(200);
    expect((await (await credential()).GET(getReq("?id=c1"))).status).toBe(200);
    expect(calls).toEqual([
      { method: "POST", path: "/v1/credentials", body: { device: "d-1", name: "planner-access" } },
      { method: "POST", path: "/v1/credentials/c1/sealed", body: { sealed: SEALED } },
      { method: "POST", path: "/v1/credentials/c1/cancel", body: {} },
      { method: "GET", path: "/v1/credentials/c1", body: undefined },
    ]);
  });

  it("another user is 403 and another origin too, with no hub call", async () => {
    h.user = user("guest");
    expect((await send({ device: "d-1", name: "planner-access" })).status).toBe(403);
    expect((await (await credential()).GET(getReq("?id=c1"))).status).toBe(403);
    h.user = user("owner");
    expect((await send({ id: "c1", sealed: SEALED }, "https://evil.example")).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a plain-text field is 400 and never reaches the hub or the answer", async () => {
    for (const b of [{ id: "c1", client_secret: "made-up" }, { id: "c1", sealed: SEALED, value: "made-up" }, { id: "c1", sealed: "made-up secret" }, { device: "d-1", name: "planner-access", key: "made-up" }, { id: "c1" }]) {
      const res = await send(b);
      expect(res.status).toBe(400);
      expect(await res.text()).not.toContain("made-up");
    }
    expect((await (await credential()).GET(getReq(""))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });
});

describe("/api/ops/connections/canvas-login (hub v3.75)", () => {
  it("a non-owner's POST and GET are 403 owner_only with no hub call", async () => {
    h.user = user("guest");
    const res = await (await canvasLogin()).POST(post("/canvas-login", { device: "d-1", label: "school2" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only" });
    expect((await (await canvasLogin()).GET(getReq("?id=r1"))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a cross-origin POST is 403 with no hub call", async () => {
    expect((await (await canvasLogin()).POST(post("/canvas-login", { device: "d-1", label: "school2" }, "https://evil.example"))).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a bad label or device is 400 with no hub call", async () => {
    for (const body of [{ device: "d-1", label: "bad label!" }, { device: "d-1", label: "-lead" }, { device: "d-1", label: "a".repeat(33) }, { device: "d-1" }, { label: "school2" }]) {
      expect((await (await canvasLogin()).POST(post("/canvas-login", body))).status).toBe(400);
    }
    expect((await (await canvasLogin()).GET(getReq(""))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("the owner's POST calls the hub's canvasLogin with (device, label) and returns its row", async () => {
    const res = await (await canvasLogin()).POST(post("/canvas-login", { device: "d-1", label: "school2" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(LOGIN_ROW);
    expect(calls).toEqual([{ method: "POST", path: "/v1/pc-agents/d-1/canvas/login", body: { label: "school2" } }]);
  });

  it("the owner's GET reads the request; no cookie, password or session is in any body", async () => {
    const res = await (await canvasLogin()).GET(getReq("?id=r1"));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toMatchObject({ id: "r1", state: "done", result: { ok: true, note: "signed in" } });
    expect(calls).toEqual([{ method: "GET", path: "/v1/pc-agents/requests/r1", body: undefined }]);
    expect(text + JSON.stringify(calls)).not.toMatch(/cookie|password|session_file|_normandy/i);
  });

  it("an old hub's 404 and a busy 409 pass through by name", async () => {
    status = 404;
    const old = await (await canvasLogin()).POST(post("/canvas-login", { device: "d-1", label: "school2" }));
    expect(old.status).toBe(404);
    status = 409;
    const busy = await (await canvasLogin()).POST(post("/canvas-login", { device: "d-1", label: "school2" }));
    expect(busy.status).toBe(409);
  });
});

describe("/api/ops/connections/claude-login (hub v3.105)", () => {
  const route = () => import("@/app/api/ops/connections/claude-login/route");
  const read = (q: string, origin = ORIGIN) => new Request(`${ORIGIN}/api/ops/connections/claude-login${q}`, { headers: { origin } });

  it("the owner starts, reads, sends the code and cancels through the hub", async () => {
    const r = await route();
    for (const b of [{ device: "d-1" }, { id: "l1", code: " abc#def " }, { id: "l1", cancel: true }]) expect((await r.POST(post("/claude-login", b))).status).toBe(200);
    expect((await r.GET(read("?id=l1"))).status).toBe(200);
    expect(calls).toEqual([
      { method: "POST", path: "/v1/claude-logins", body: { device: "d-1" } },
      { method: "POST", path: "/v1/claude-logins/l1/code", body: { code: "abc#def" } },
      { method: "POST", path: "/v1/claude-logins/l1/cancel", body: {} },
      { method: "GET", path: "/v1/claude-logins/l1", body: undefined },
    ]);
  });

  it("an MCP server's sign-in names the server and takes the whole address the browser ended on (hub v3.107)", async () => {
    const r = await route();
    const back = `http://localhost:3118/callback?code=${"c".repeat(3000)}`;
    for (const b of [{ device: "d-1", connection: "personal-fake" }, { id: "l1", code: back }]) expect((await r.POST(post("/claude-login", b))).status).toBe(200);
    expect(calls).toEqual([
      { method: "POST", path: "/v1/claude-logins", body: { device: "d-1", connection: "personal-fake" } },
      { method: "POST", path: "/v1/claude-logins/l1/code", body: { code: back } },
    ]);
    for (const connection of ["", 7, null, "x".repeat(201)]) expect((await r.POST(post("/claude-login", { device: "d-1", connection }))).status).toBe(400);
    expect((await r.POST(post("/claude-login", { id: "l1", code: "c".repeat(4001) }))).status).toBe(400);
    expect(calls).toHaveLength(2);
  });

  it("nobody else, no other origin and no bad body reaches the hub", async () => {
    const r = await route();
    expect((await r.POST(post("/claude-login", { device: "d-1" }, "https://evil.example"))).status).toBe(403);
    for (const b of [{}, { id: "l1" }, { id: "l1", code: "" }, { id: "l1", cancel: "yes" }]) expect((await r.POST(post("/claude-login", b))).status).toBe(400);
    expect((await r.GET(read(""))).status).toBe(400);
    h.user = user("guest");
    expect((await r.POST(post("/claude-login", { device: "d-1" }))).status).toBe(403);
    expect((await r.GET(read("?id=l1"))).status).toBe(403);
    h.user = null;
    expect((await r.POST(post("/claude-login", { device: "d-1" }))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
