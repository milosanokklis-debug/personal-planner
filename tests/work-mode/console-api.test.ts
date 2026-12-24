process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job } from "@ops-hub/client";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  cookies: {} as Record<string, string>,
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (n in h.cookies ? { name: n, value: h.cookies[n] } : undefined) }) }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const CONSOLE = { lane: "work", state: "running", session_id: "s1", reset_at: null, status: "Reading", last_seq: 9, pending: { owner: false, events: 0 }, turn: null };
const MSG = { seq: 9, lane: "work", role: "console", kind: "text", body: { text: "hi" }, created_at: "2026-11-29T00:00:00Z" };
const JOB: Job = {
  id: "j1", lane: "personal", repo: "o/r", path: ".", title: "T", prompt: "P", idempotency_key: "k", state: "draft",
  lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [], progress: [], flags: [], last_activity_at: "2026-11-29T00:00:00Z",
};

type Call = { method: string; path: string; search: string; body: unknown; headers: Headers };
let calls: Call[] = [];
let failWith: number | null = null;
let msgs: unknown[] = [];
let projects: unknown[] = [];

beforeAll(() => migrate(getDb()));
beforeEach(() => {
  const db = getDb();
  db.prepare("DELETE FROM users").run();
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
  msgs = [MSG];
  projects = [];
  h.cookies = {};
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  calls = [];
  failWith = null;
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    calls.push({ method: init?.method ?? "GET", path: url.pathname, search: url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) });
    const ok = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
    if (failWith) return ok({ error: "boom", detail: "secret detail" }, failWith);
    const p = url.pathname;
    if (/^\/v1\/consoles\/(work|personal)$/.test(p)) return ok({ ...CONSOLE, lane: p.split("/")[3] });
    if (/^\/v1\/consoles\/work\/terminals(\/\d+\/close)?$/.test(p)) {
      if (init?.method === "POST" && !p.endsWith("close")) return ok({ ...CONSOLE, terminal: 2, name: "Terminal 2" }, 201);
      return ok([{ ...CONSOLE, terminal: 1, name: "Terminal 1" }]);
    }
    if (/^\/v1\/consoles\/work\/terminals\/\d+$/.test(p)) return ok({ ...CONSOLE, terminal: 2, name: JSON.parse(String(init?.body)).name });
    if (/\/messages$/.test(p) && init?.method === "POST") return ok({ ...MSG, seq: 10, role: "owner", body: JSON.parse(String(init.body)) }, 201);
    if (/\/messages$/.test(p)) return ok(msgs);
    if (/\/(stop|reset)$/.test(p) && p.startsWith("/v1/consoles/")) return ok({ ...CONSOLE, state: p.endsWith("stop") ? "stopping" : "running", session_id: p.endsWith("reset") ? null : "s1" });
    if (p === "/v1/jobs") return ok([JOB, { ...JOB, id: "w1", lane: "work", repo: "o/w" }]);
    if (p === "/v1/projects") return ok(projects);
    if (p === "/v1/jobs/j1") return ok(JOB);
    if (p === "/v1/jobs/j1/cancel") return ok({ ...JOB, state: "dead" });
    if (p === "/v1/projects/p1/console") return init?.method === "POST" ? ok({ ...CONSOLE, terminal: 7, project_id: "p1" }, 201) : ok({ error: "no_console", detail: "" }, 404);
    return ok({ error: "not_found", detail: "" }, 404);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const ctx = <T extends Record<string, string>>(params: T) => ({ params: Promise.resolve(params) });
const get = (path: string) => new Request(`${ORIGIN}${path}`);
const post = (path: string, body: unknown = {}, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

const consoleRoute = () => import("@/app/api/ops/console/[lane]/route");
const messagesRoute = () => import("@/app/api/ops/console/[lane]/messages/route");
const stopRoute = () => import("@/app/api/ops/console/[lane]/stop/route");
const resetRoute = () => import("@/app/api/ops/console/[lane]/reset/route");
const clearRoute = () => import("@/app/api/ops/console/[lane]/clear/route");
const terminalsRoute = () => import("@/app/api/ops/console/[lane]/terminals/route");
const terminalRoute = () => import("@/app/api/ops/console/[lane]/terminals/[n]/route");
const closeRoute = () => import("@/app/api/ops/console/[lane]/terminals/[n]/close/route");
const boardRoute = () => import("@/app/api/ops/console/[lane]/board/route");
const dashboardRoute = () => import("@/app/api/ops/console/[lane]/dashboard/route");
const jobRoute = () => import("@/app/api/ops/console/jobs/[id]/route");
const cancelRoute = () => import("@/app/api/ops/console/jobs/[id]/cancel/route");

describe("GET /api/ops/console/:lane", () => {
  it("AC-4.1 returns the console and the messages after a seq", async () => {
    const res = await (await consoleRoute()).GET(get("/api/ops/console/work?after=5"), ctx({ lane: "work" }));
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b.console).toMatchObject({ lane: "work", state: "running", status: "Reading" });
    expect(b.messages).toEqual([MSG]);
    const m = calls.find((c) => c.path === "/v1/consoles/work/messages")!;
    expect(new URLSearchParams(m.search).get("after")).toBe("5");
    expect(calls.some((c) => c.path === "/v1/consoles/work")).toBe(true);
  });

  it("AC-4.1 without after it reads the latest messages", async () => {
    const res = await (await consoleRoute()).GET(get("/api/ops/console/personal"), ctx({ lane: "personal" }));
    expect(res.status).toBe(200);
    expect(calls.find((c) => c.path === "/v1/consoles/personal/messages")!.search).toBe("");
  });

  it("AC-4.2 a bad lane is 404 and a bad after is 400, with no hub call", async () => {
    const { GET } = await consoleRoute();
    expect((await GET(get("/api/ops/console/all"), ctx({ lane: "all" }))).status).toBe(404);
    for (const after of ["x", "1.5", "-1", ""]) {
      expect((await GET(get(`/api/ops/console/work?after=${after}`), ctx({ lane: "work" }))).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});

describe("POST /api/ops/console/:lane/messages", () => {
  it("AC-4.3 posts the owner's text and answers 201 with the message", async () => {
    const res = await (await messagesRoute()).POST(post("/api/ops/console/personal/messages", { text: "  what is stuck?  " }), ctx({ lane: "personal" }));
    expect(res.status).toBe(201);
    expect((await res.json()).body).toEqual({ text: "what is stuck?" });
    const c = calls.find((x) => x.method === "POST")!;
    expect(c.path).toBe("/v1/consoles/personal/messages");
    expect(c.body).toEqual({ text: "what is stuck?" });
  });

  it("AC-4.3 empty, missing or too long text is 400 with no hub call", async () => {
    const { POST } = await messagesRoute();
    for (const body of [{}, { text: "   " }, { text: 5 }, { text: "x".repeat(20_001) }]) {
      expect((await POST(post("/api/ops/console/work/messages", body), ctx({ lane: "work" }))).status).toBe(400);
    }
    expect((await POST(post("/api/ops/console/work/messages", { text: "x".repeat(20_000) }), ctx({ lane: "work" }))).status).toBe(201);
    expect(calls).toHaveLength(1);
  });

  it("passes via concierge to the hub; another via is 400 with no hub call; without via the body is unchanged", async () => {
    const { POST } = await messagesRoute();
    expect((await POST(post("/api/ops/console/hub/messages", { text: "retry it", via: "concierge" }), ctx({ lane: "hub" }))).status).toBe(201);
    expect(calls.at(-1)).toMatchObject({ path: "/v1/consoles/hub/messages", body: { text: "retry it", via: "concierge" } });
    expect((await POST(post("/api/ops/console/hub/messages", { text: "x", via: "other" }), ctx({ lane: "hub" }))).status).toBe(400);
    expect(calls).toHaveLength(1);
    await POST(post("/api/ops/console/hub/messages", { text: "plain" }), ctx({ lane: "hub" }));
    expect(calls.at(-1)?.body).toEqual({ text: "plain" });
  });
});

describe("stop and reset", () => {
  it("AC-4.4 stop and reset call the hub and return the console", async () => {
    const stop = await (await stopRoute()).POST(post("/api/ops/console/work/stop"), ctx({ lane: "work" }));
    expect(stop.status).toBe(200);
    expect((await stop.json()).state).toBe("stopping");
    const reset = await (await resetRoute()).POST(post("/api/ops/console/personal/reset"), ctx({ lane: "personal" }));
    expect(reset.status).toBe(200);
    expect((await reset.json()).session_id).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /v1/consoles/work/stop", "POST /v1/consoles/personal/reset"]);
  });
});

describe("clear (a view reset per user, lane and terminal)", () => {
  const msg = (seq: number) => ({ ...MSG, seq, terminal: 1 });
  const seqs = async (r: Response) => ((await r.json()).messages as { seq: number }[]).map((m) => m.seq);
  const snapshot = async () => (await consoleRoute()).GET(get("/api/ops/console/work"), ctx({ lane: "work" }));

  it("hides the messages up to the clear point after a reload, shows new ones, and only for this user", async () => {
    msgs = [1, 2, 3, 4, 5].map(msg);
    const res = await (await clearRoute()).POST(post("/api/ops/console/work/clear", { seq: 5 }), ctx({ lane: "work" }));
    expect(res.status).toBe(200);
    expect(await seqs(await snapshot())).toEqual([]);
    msgs = [...msgs, msg(6)];
    expect(await seqs(await snapshot())).toEqual([6]);
    h.user = { id: "u2", email: "u2@x.test", name: null, picture: null };
    expect(await seqs(await snapshot())).toEqual([1, 2, 3, 4, 5, 6]);
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
  });

  it("a clear point never moves back, and a bad seq is 400", async () => {
    msgs = [1, 2, 3, 4, 5].map(msg);
    const { POST } = await clearRoute();
    await POST(post("/api/ops/console/work/clear", { seq: 4 }), ctx({ lane: "work" }));
    await POST(post("/api/ops/console/work/clear", { seq: 2 }), ctx({ lane: "work" }));
    expect(await seqs(await snapshot())).toEqual([5]);
    for (const seq of [-1, 1.5, "3", null]) {
      expect((await POST(post("/api/ops/console/work/clear", { seq }), ctx({ lane: "work" }))).status).toBe(400);
    }
  });
});

describe("terminals (hub v3.59)", () => {
  const l = ctx({ lane: "work" });
  const hub = () => calls.map((c) => `${c.method} ${c.path}${c.search}`);

  it("?terminal=2 reaches the hub on the snapshot, a message, stop and reset; terminal 1 sends none", async () => {
    await (await consoleRoute()).GET(get("/api/ops/console/work?terminal=2&after=3"), l);
    await (await messagesRoute()).POST(post("/api/ops/console/work/messages?terminal=2", { text: "quick one" }), l);
    await (await stopRoute()).POST(post("/api/ops/console/work/stop?terminal=2"), l);
    await (await resetRoute()).POST(post("/api/ops/console/work/reset?terminal=2"), l);
    await (await messagesRoute()).POST(post("/api/ops/console/work/messages", { text: "on one" }), l);
    expect(hub()).toEqual([
      "GET /v1/consoles/work?terminal=2", "GET /v1/consoles/work/messages?after=3&terminal=2", "POST /v1/consoles/work/messages?terminal=2",
      "POST /v1/consoles/work/stop?terminal=2", "POST /v1/consoles/work/reset?terminal=2", "POST /v1/consoles/work/messages",
    ]);
  });

  it("a terminal's clear point is its own", async () => {
    msgs = [{ ...MSG, seq: 3 }];
    await (await clearRoute()).POST(post("/api/ops/console/work/clear?terminal=2", { seq: 3 }), l);
    const seqs = async (q: string) => ((await (await (await consoleRoute()).GET(get(`/api/ops/console/work${q}`), l)).json()).messages as { seq: number }[]).map((m) => m.seq);
    expect(await seqs("?terminal=2")).toEqual([]);
    expect(await seqs("")).toEqual([3]);
  });

  it("lists, opens, renames and closes terminals through the hub", async () => {
    expect((await (await terminalsRoute()).GET(get("/api/ops/console/work/terminals"), l)).status).toBe(200);
    const opened = await (await terminalsRoute()).POST(post("/api/ops/console/work/terminals", { name: "Quick" }), l);
    expect(opened.status).toBe(201);
    expect((await opened.json()).terminal).toBe(2);
    const n = ctx({ lane: "work", n: "2" });
    expect(await (await (await terminalRoute()).POST(post("/api/ops/console/work/terminals/2", { name: "Ask" }), n)).json()).toMatchObject({ name: "Ask" });
    expect((await (await closeRoute()).POST(post("/api/ops/console/work/terminals/2/close"), n)).status).toBe(200);
    expect(hub()).toEqual(["GET /v1/consoles/work/terminals", "POST /v1/consoles/work/terminals", "POST /v1/consoles/work/terminals/2", "POST /v1/consoles/work/terminals/2/close"]);
    expect(calls[1].body).toEqual({ name: "Quick" });
    expect(calls[2].body).toEqual({ name: "Ask" });
  });

  it("a bad terminal or name is 400 with no hub call", async () => {
    for (const t of ["x", "0", "1.5", "-2", "", "10000000"]) {
      const q = `?terminal=${encodeURIComponent(t)}`;
      const results = [
        await (await consoleRoute()).GET(get(`/api/ops/console/work${q}`), l),
        await (await messagesRoute()).POST(post(`/api/ops/console/work/messages${q}`, { text: "hi" }), l),
        await (await stopRoute()).POST(post(`/api/ops/console/work/stop${q}`), l),
        await (await resetRoute()).POST(post(`/api/ops/console/work/reset${q}`), l),
        await (await clearRoute()).POST(post(`/api/ops/console/work/clear${q}`, { seq: 1 }), l),
        await (await closeRoute()).POST(post(`/api/ops/console/work/terminals/${t}/close`), ctx({ lane: "work", n: t })),
        await (await terminalRoute()).POST(post(`/api/ops/console/work/terminals/${t}`, { name: "A" }), ctx({ lane: "work", n: t })),
      ];
      expect(results.map((r) => r.status), t).toEqual([400, 400, 400, 400, 400, 400, 400]);
    }
    for (const name of [5, "", "x".repeat(41)]) {
      expect((await (await terminalsRoute()).POST(post("/api/ops/console/work/terminals", { name }), l)).status).toBe(400);
      expect((await (await terminalRoute()).POST(post("/api/ops/console/work/terminals/2", { name }), ctx({ lane: "work", n: "2" }))).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});

describe("auth and origin", () => {
  it("AC-4.5 no session is 401 on every route, with no hub call", async () => {
    h.user = null;
    const l = ctx({ lane: "work" });
    const j = ctx({ id: "j1" });
    const results = [
      await (await consoleRoute()).GET(get("/api/ops/console/work"), l),
      await (await messagesRoute()).POST(post("/api/ops/console/work/messages", { text: "hi" }), l),
      await (await stopRoute()).POST(post("/api/ops/console/work/stop"), l),
      await (await resetRoute()).POST(post("/api/ops/console/work/reset"), l),
      await (await boardRoute()).GET(get("/api/ops/console/work/board"), l),
      await (await dashboardRoute()).GET(get("/api/ops/console/work/dashboard"), l),
      await (await jobRoute()).GET(get("/api/ops/console/jobs/j1"), j),
      await (await cancelRoute()).POST(post("/api/ops/console/jobs/j1/cancel"), j),
    ];
    expect(results.map((r) => r.status)).toEqual([401, 401, 401, 401, 401, 401, 401, 401]);
    expect(calls).toEqual([]);
  });

  it("AC-4.5 a foreign Origin on a POST is 403, with no hub call", async () => {
    const l = ctx({ lane: "work" });
    const evil = "https://evil.example";
    const results = [
      await (await messagesRoute()).POST(post("/api/ops/console/work/messages", { text: "hi" }, evil), l),
      await (await stopRoute()).POST(post("/api/ops/console/work/stop", {}, evil), l),
      await (await resetRoute()).POST(post("/api/ops/console/work/reset", {}, evil), l),
      await (await cancelRoute()).POST(post("/api/ops/console/jobs/j1/cancel", {}, evil), ctx({ id: "j1" })),
    ];
    expect(results.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    expect(calls).toEqual([]);
  });
});

describe("hub failures", () => {
  it("AC-4.6 not configured is 503 and the token never reaches the browser", async () => {
    delete process.env.OPS_HUB_URL;
    const res = await (await consoleRoute()).GET(get("/api/ops/console/work"), ctx({ lane: "work" }));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "hub_not_configured" });
  });

  it("AC-4.6 a hub 409 passes through by name only; a 500 becomes 502", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    failWith = 409;
    const res = await (await stopRoute()).POST(post("/api/ops/console/work/stop"), ctx({ lane: "work" }));
    expect(res.status).toBe(409);
    const text = await res.text();
    expect(text).not.toMatch(/secret detail|csecret/);
    failWith = 500;
    expect((await (await consoleRoute()).GET(get("/api/ops/console/work"), ctx({ lane: "work" }))).status).toBe(502);
  });

  it("AC-4.6 the Access token goes to the hub in headers", async () => {
    await (await consoleRoute()).GET(get("/api/ops/console/work"), ctx({ lane: "work" }));
    expect(calls[0].headers.get("CF-Access-Client-Id")).toBe("cid");
    expect(calls[0].headers.get("CF-Access-Client-Secret")).toBe("csecret");
  });
});

describe("board, job and cancel", () => {
  it("AC-4.7 the board has only the lane's repos", async () => {
    const res = await (await boardRoute()).GET(get("/api/ops/console/personal/board"), ctx({ lane: "personal" }));
    expect(res.status).toBe(200);
    const b = await res.json();
    expect(b.lane).toBe("personal");
    expect(b.repos.map((r: { repo: string }) => r.repo)).toEqual(["o/r"]);
    expect(calls.find((c) => c.path === "/v1/projects")?.search).toBe("?lane=personal");
    expect((await (await boardRoute()).GET(get("/api/ops/console/x/board"), ctx({ lane: "x" }))).status).toBe(404);
  });

  it("project labels step 5: the sidebar board keeps the projects the wm-project-labels cookie shows, archived hidden by default", async () => {
    const proj = (id: string, label: string | null) => ({
      id, lane: "work", title: id, state: "active", drive: "plan", label, doc_version: 1, updated_at: "2026-11-29T00:00:00Z", change_seq: 0,
      sections: { total: 0, done: 0, failed: 0, active: 0, ready: 0, blocked: 0, skipped: 0 },
    });
    projects = [proj("on", "ongoing"), proj("arch", "archived")];
    const ids = async () => ((await (await (await boardRoute()).GET(get("/api/ops/console/work/board"), ctx({ lane: "work" }))).json()).projects as { id: string }[]).map((p) => p.id);
    expect(await ids()).toEqual(["on"]);
    h.cookies["wm-project-labels"] = '["archived"]';
    expect(await ids()).toEqual(["arch"]);
  });

  it("the hub board answers", async () => {
    const res = await (await boardRoute()).GET(get("/api/ops/console/hub/board"), ctx({ lane: "hub" }));
    expect(res.status).toBe(200);
    expect((await res.json()).lane).toBe("hub");
    expect(calls.find((c) => c.path === "/v1/projects")?.search).toBe("?lane=hub");
  });

  it("the dashboard is the lane's own: its repos, needs-you and totals only", async () => {
    const res = await (await dashboardRoute()).GET(get("/api/ops/console/personal/dashboard"), ctx({ lane: "personal" }));
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.lane).toBe("personal");
    expect(d.repos.map((r: { repo: string }) => r.repo)).toEqual(["o/r"]);
    expect(d.stats).toMatchObject({ total: 1, open: 1 });
    // GET /changes first (this fake hub predates it: 404), then the full job list.
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/changes", "GET /v1/jobs"]);
    expect((await (await dashboardRoute()).GET(get("/api/ops/console/x/dashboard"), ctx({ lane: "x" }))).status).toBe(404);
    expect(calls).toHaveLength(2);
  });

  it("the dashboard answers a hub failure the way the board does", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const fail of [500, 401]) {
      failWith = fail;
      const board = await (await boardRoute()).GET(get("/api/ops/console/work/board"), ctx({ lane: "work" }));
      const dash = await (await dashboardRoute()).GET(get("/api/ops/console/work/dashboard"), ctx({ lane: "work" }));
      expect(dash.status).toBe(board.status);
      expect(await dash.json()).toEqual(await board.json());
    }
    delete process.env.OPS_HUB_URL;
    const dash = await (await dashboardRoute()).GET(get("/api/ops/console/work/dashboard"), ctx({ lane: "work" }));
    expect(dash.status).toBe(503);
    expect(await dash.json()).toEqual({ error: "hub_not_configured" });
  });

  it("AC-4.7 one job comes back as the job view", async () => {
    const res = await (await jobRoute()).GET(get("/api/ops/console/jobs/j1"), ctx({ id: "j1" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "j1", state: "draft", actions: { submit: true, cancel: true } });
    expect((await (await jobRoute()).GET(get("/api/ops/console/jobs/nope"), ctx({ id: "nope" }))).status).toBe(404);
  });

  it("AC-4.7 cancel sends the note to the hub and returns the job view", async () => {
    const res = await (await cancelRoute()).POST(post("/api/ops/console/jobs/j1/cancel", { note: "not needed" }), ctx({ id: "j1" }));
    expect(res.status).toBe(200);
    expect((await res.json()).state).toBe("dead");
    expect(calls[0]).toMatchObject({ method: "POST", path: "/v1/jobs/j1/cancel", body: { note: "not needed" } });
  });
});

describe("project console route (hub v3.76)", () => {
  const route = () => import("@/app/api/ops/projects/[id]/console/route");
  const p = ctx({ id: "p1" });

  it("GET answers 200 with a null terminal for no_console and POST opens the console", async () => {
    const got = await (await route()).GET(get("/api/ops/projects/p1/console"), p);
    expect(got.status).toBe(200);
    expect(await got.json()).toEqual({ terminal: null });
    const opened = await (await route()).POST(post("/api/ops/projects/p1/console"), p);
    expect(opened.status).toBe(201);
    expect((await opened.json()).terminal).toBe(7);
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual(["GET /v1/projects/p1/console", "POST /v1/projects/p1/console"]);
  });

  it("GET keeps a not_found (older hub, unknown project) a 404", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const got = await (await route()).GET(get("/api/ops/projects/p2/console"), ctx({ id: "p2" }));
    expect(got.status).toBe(404);
    expect(await got.json()).toEqual({ error: "not_found" });
  });

  it("refuses a signed-out user and a foreign origin with no hub call", async () => {
    const { GET, POST } = await route();
    expect((await POST(post("/api/ops/projects/p1/console", {}, "https://evil.test"), p)).status).toBe(403);
    h.user = null;
    expect((await GET(get("/api/ops/projects/p1/console"), p)).status).toBe(401);
    expect((await POST(post("/api/ops/projects/p1/console"), p)).status).toBe(401);
    expect(calls).toEqual([]);
  });
});
