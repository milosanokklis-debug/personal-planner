process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_FOUND, healthFixture, usageFixture } from "../fixtures/hub-admin";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { getDb, migrate } from "@/lib/db";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret", LOCAL_USER_EMAIL: "owner@x.test" };
const AUDITOR = { key: "agent-audit", enabled: false, cadence: "weekly", targets: null, last_run_at: null, next_run_at: null, current_target: null, running_job_id: null,
  selftest: { state: null, at: null, details: null }, stats: { fix_jobs_started: 0, fix_jobs_merged: 0, cost_usd: 0, fix_cost_usd: 0, findings_open: 0 } };
const AUDITORS = { kill_switch: false, auditors: [AUDITOR] };
const FINDINGS = { findings: [], target_notes: [] };
const SWEEPS = { sweeps: [] };
const user = (id: string) => ({ id, email: `${id}@x.test`, name: null, picture: null });

let calls: string[] = [];
let sent: { method: string; path: string; body: unknown }[] = [];
let oldHub = false;
const TEST_JOB = () => Response.json({ id: "job-1", auditor: "agent-audit", test_target: "agents/a.md" }, { status: 201 });
let testReply = TEST_JOB;
let keyReply = () => Response.json({ ...AUDITOR, enabled: true });
let clock = Date.parse("2026-12-05T12:00:00Z");

beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = user("owner");
  calls = [];
  sent = [];
  oldHub = false;
  testReply = TEST_JOB;
  keyReply = () => Response.json({ ...AUDITOR, enabled: true });
  // Each test starts an hour later, so the server-side read cache of an earlier test has expired.
  clock += 3_600_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    calls.push(url.pathname + url.search);
    const method = init?.method ?? "GET";
    sent.push({ method, path: url.pathname + url.search, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
    if (oldHub) return Response.json(NOT_FOUND, { status: 404 });
    if (url.pathname === "/v1/admin/health") return Response.json(healthFixture(clock));
    if (url.pathname === "/v1/admin/auditors") return Response.json(method === "GET" ? AUDITORS : { ...AUDITORS, kill_switch: true });
    if (url.pathname === "/v1/admin/auditors/agent-audit/test") return testReply();
    if (url.pathname === "/v1/admin/auditors/agent-audit") return keyReply();
    if (url.pathname === "/v1/admin/auditors/agent-improver/test") return testReply();
    if (url.pathname === "/v1/admin/auditors/agent-improver") return Response.json({ ...AUDITOR, key: "agent-improver" });
    if (url.pathname === "/v1/admin/auditors/hub-improver/test") return testReply();
    if (url.pathname === "/v1/admin/auditors/hub-improver") return Response.json({ ...AUDITOR, key: "hub-improver" });
    if (url.pathname === "/v1/admin/findings") return Response.json(FINDINGS);
    if (url.pathname === "/v1/admin/sweeps") return Response.json(SWEEPS);
    if (url.pathname === "/v1/admin/usage") return Response.json(usageFixture(url.searchParams.get("by") as "agent", url.searchParams.get("range") as "7d", clock));
    return Response.json(NOT_FOUND, { status: 404 });
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const health = async () => (await import("@/app/api/ops/hub-admin/health/route")).GET();
const usage = async (q: string) => (await import("@/app/api/ops/hub-admin/usage/route")).GET(new Request(`${ORIGIN}/api/ops/hub-admin/usage${q}`));

describe("/api/ops/hub-admin/health", () => {
  it("a non-owner gets 403 owner_only with no hub call", async () => {
    h.user = user("guest");
    const res = await health();
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only" });
    expect(calls).toHaveLength(0);
  });

  it("without a session it is 401 with no hub call", async () => {
    h.user = null;
    expect((await health()).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("the owner gets the hub's answer", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: healthFixture(clock) });
    expect(calls).toEqual(["/v1/admin/health"]);
  });

  it("is read from the hub at most once a minute", async () => {
    await health();
    vi.setSystemTime(clock + 59_000);
    await health();
    expect(calls).toHaveLength(1);
    vi.setSystemTime(clock + 61_000);
    await health();
    expect(calls).toHaveLength(2);
  });

  it("an old hub (404) answers {value: null}", async () => {
    oldHub = true;
    const res = await health();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: null });
  });
});

describe("/api/ops/hub-admin/usage", () => {
  it("a bad by or range is 400 with no hub call", async () => {
    expect((await usage("?by=bogus&range=7d")).status).toBe(400);
    expect((await usage("?by=agent&range=2d")).status).toBe(400);
    expect((await usage("?by=agent")).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("a non-owner gets 403 owner_only with no hub call", async () => {
    h.user = user("guest");
    const res = await usage("?by=agent&range=7d");
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only" });
    expect(calls).toHaveLength(0);
  });

  it("the owner gets the hub's answer for that by and range", async () => {
    const res = await usage("?by=repo&range=30d");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: usageFixture("repo", "30d", clock) });
    expect(calls).toEqual(["/v1/admin/usage?by=repo&range=30d"]);
  });

  it("is read from the hub once per by:range within 5 minutes", async () => {
    await usage("?by=agent&range=7d");
    vi.setSystemTime(clock + 4 * 60_000);
    await usage("?by=agent&range=7d");
    expect(calls).toHaveLength(1);
    await usage("?by=agent&range=1d");
    expect(calls).toHaveLength(2);
    vi.setSystemTime(clock + 6 * 60_000);
    await usage("?by=agent&range=7d");
    expect(calls).toHaveLength(3);
  });

  it("an old hub (404) answers {value: null}", async () => {
    oldHub = true;
    expect(await (await usage("?by=agent&range=7d")).json()).toEqual({ value: null });
  });

  it("an unreachable hub is 503 hub_unavailable and is not cached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError("fetch failed"));
    const res = await usage("?by=lane&range=1y");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "hub_unavailable" });
    expect((await usage("?by=lane&range=1y")).status).toBe(200);
  });
});

const auditorsRoute = () => import("@/app/api/ops/hub-admin/auditors/route");
const keyRoute = () => import("@/app/api/ops/hub-admin/auditors/[key]/route");
const patch = (path: string, body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/hub-admin/${path}`, { method: "PATCH", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
const patchKey = async (key: string, body: unknown, origin?: string) =>
  (await keyRoute()).PATCH(patch(`auditors/${key}`, body, origin), { params: Promise.resolve({ key }) });
const patchKill = async (body: unknown, origin?: string) => (await auditorsRoute()).PATCH(patch("auditors", body, origin));

describe("/api/ops/hub-admin/auditors", () => {
  it("a non-owner gets 403 owner_only from GET and both PATCHes, with no hub call", async () => {
    h.user = user("guest");
    for (const res of [await (await auditorsRoute()).GET(), await patchKey("agent-audit", { enabled: true }), await patchKill({ kill_switch: true })]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "owner_only" });
    }
    expect(calls).toHaveLength(0);
  });

  it("a PATCH from another origin is 403 forbidden with no hub call", async () => {
    expect((await patchKey("agent-audit", { enabled: true }, "https://evil.test")).status).toBe(403);
    expect((await patchKill({ kill_switch: true }, "https://evil.test")).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("the owner GETs the hub's auditors, read at most once a minute", async () => {
    const res = await (await auditorsRoute()).GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: AUDITORS });
    vi.setSystemTime(clock + 59_000);
    await (await auditorsRoute()).GET();
    expect(calls).toEqual(["/v1/admin/auditors"]);
  });

  it("an old hub (404) answers {value: null}", async () => {
    oldHub = true;
    const res = await (await auditorsRoute()).GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ value: null });
  });

  it("a bad key or body is 400 with no hub call", async () => {
    for (const [key, body] of [
      ["bogus", { enabled: true }],
      ["agent-audit", { cadence: "yearly" }],
      ["agent-audit", { enabled: "yes" }],
      ["agent-audit", { run_now: false }],
      ["agent-audit", { enabled: true, extra: 1 }],
      ["agent-audit", {}],
    ] as const) expect((await patchKey(key, body)).status).toBe(400);
    for (const body of [{}, { kill_switch: "on" }, { kill_switch: true, enabled: true }]) expect((await patchKill(body)).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("inherited or prototype keys in the body are 400, not passed on or a crash", async () => {
    expect((await patchKey("agent-audit", { constructor: 1 })).status).toBe(400);
    expect((await patchKey("agent-audit", { toString: 1 })).status).toBe(400);
    const raw = new Request(`${ORIGIN}/api/ops/hub-admin/auditors/agent-audit`, { method: "PATCH", headers: { origin: ORIGIN, "content-type": "application/json" }, body: '{"__proto__":1}' });
    expect((await (await keyRoute()).PATCH(raw, { params: Promise.resolve({ key: "agent-audit" }) })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("PATCH {enabled:true} goes to the hub and answers the hub's auditor", async () => {
    const res = await patchKey("agent-audit", { enabled: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...AUDITOR, enabled: true });
    expect(sent).toEqual([{ method: "PATCH", path: "/v1/admin/auditors/agent-audit", body: { enabled: true } }]);
  });

  it("PATCH {run_now} for agent-improver is accepted and forwarded with the same key", async () => {
    const res = await patchKey("agent-improver", { run_now: true });
    expect(res.status).toBe(200);
    expect(sent).toEqual([{ method: "PATCH", path: "/v1/admin/auditors/agent-improver", body: { run_now: true } }]);
  });

  it("PATCH {run_now} for hub-improver is accepted and forwarded with the same key", async () => {
    const res = await patchKey("hub-improver", { run_now: true });
    expect(res.status).toBe(200);
    expect(sent).toEqual([{ method: "PATCH", path: "/v1/admin/auditors/hub-improver", body: { run_now: true } }]);
  });

  it("PATCH {cadence, run_now} passes both through", async () => {
    await patchKey("agent-audit", { cadence: "daily", run_now: true });
    expect(sent[0].body).toEqual({ cadence: "daily", run_now: true });
  });

  it("a hub refusal of run_now (409) passes its reason on as the error", async () => {
    const why = "job_open: one of its jobs is still open";
    keyReply = () => Response.json({ error: "bad_state", detail: why }, { status: 409 });
    const res = await patchKey("agent-audit", { run_now: true });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: why });
  });

  it("PATCH {kill_switch:true} goes to PATCH /admin/auditors and answers the full list", async () => {
    const res = await patchKill({ kill_switch: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...AUDITORS, kill_switch: true });
    expect(sent).toEqual([{ method: "PATCH", path: "/v1/admin/auditors", body: { kill_switch: true } }]);
  });

  it("a successful PATCH drops the cached auditors, so the next GET reads the hub", async () => {
    await (await auditorsRoute()).GET();
    await patchKey("agent-audit", { enabled: true });
    await (await auditorsRoute()).GET();
    expect(calls).toEqual(["/v1/admin/auditors", "/v1/admin/auditors/agent-audit", "/v1/admin/auditors"]);
  });
});

describe("/api/ops/hub-admin/auditors/[key]/test", () => {
  const testRoute = () => import("@/app/api/ops/hub-admin/auditors/[key]/test/route");
  const postTest = async (key: string, body: unknown, origin = ORIGIN) =>
    (await testRoute()).POST(
      new Request(`${ORIGIN}/api/ops/hub-admin/auditors/${key}/test`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ key }) },
    );

  it("a test run for agent-improver is forwarded with the same key", async () => {
    const res = await postTest("agent-improver", { target: "agents/a.md" });
    expect(res.status).toBe(201);
    expect(sent[0]).toEqual({ method: "POST", path: "/v1/admin/auditors/agent-improver/test", body: { target: "agents/a.md" } });
  });

  it("a test run for hub-improver is forwarded with the same key", async () => {
    const res = await postTest("hub-improver", { target: "system" });
    expect(res.status).toBe(201);
    expect(sent[0]).toEqual({ method: "POST", path: "/v1/admin/auditors/hub-improver/test", body: { target: "system" } });
  });

  it("a non-owner gets 403 owner_only and another origin 403 forbidden, with no hub call", async () => {
    expect((await postTest("agent-audit", { target: "agents/a.md" }, "https://evil.test")).status).toBe(403);
    h.user = user("guest");
    const res = await postTest("agent-audit", { target: "agents/a.md" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only" });
    expect(calls).toHaveLength(0);
  });

  it("a bad key or body is 400 with no hub call", async () => {
    for (const [key, body] of [
      ["lane-sweep", { target: "a" }],
      ["bogus", { target: "a" }],
      ["agent-audit", {}],
      ["agent-audit", { target: "" }],
      ["agent-audit", { target: "   " }],
      ["agent-audit", { target: 5 }],
      ["agent-audit", { target: "x".repeat(301) }],
      ["agent-audit", { target: "a", extra: 1 }],
    ] as const) expect((await postTest(key, body)).status, JSON.stringify([key, body])).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("a good body goes to the hub's POST and answers its job with 201", async () => {
    const res = await postTest("agent-audit", { target: "agents/a.md" });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: "job-1", auditor: "agent-audit", test_target: "agents/a.md" });
    expect(sent).toEqual([{ method: "POST", path: "/v1/admin/auditors/agent-audit/test", body: { target: "agents/a.md" } }]);
  });

  it("a hub refusal (409) passes its reason on as the error", async () => {
    const why = "self-test is failing: rerun the self-test (opsctl audit selftest) first";
    testReply = () => Response.json({ error: "bad_state", detail: why }, { status: 409 });
    const res = await postTest("agent-audit", { target: "agents/a.md" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: why });
  });

  it("a started test run drops the cached auditors, so the next GET reads the hub", async () => {
    await (await auditorsRoute()).GET();
    await postTest("agent-audit", { target: "agents/a.md" });
    await (await auditorsRoute()).GET();
    expect(calls).toEqual(["/v1/admin/auditors", "/v1/admin/auditors/agent-audit/test", "/v1/admin/auditors"]);
  });
});

describe("/api/ops/hub-admin/findings and sweeps", () => {
  const findings = async (q = "") => (await import("@/app/api/ops/hub-admin/findings/route")).GET(new Request(`${ORIGIN}/api/ops/hub-admin/findings${q}`));
  const sweeps = async () => (await import("@/app/api/ops/hub-admin/sweeps/route")).GET();

  it("a non-owner gets 403 owner_only with no hub call", async () => {
    h.user = user("guest");
    expect((await findings()).status).toBe(403);
    expect((await sweeps()).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("the owner gets the hub's findings, all or of one auditor", async () => {
    expect(await (await findings()).json()).toEqual({ value: FINDINGS });
    await findings("?auditor=lane-sweep");
    expect(calls).toEqual(["/v1/admin/findings", "/v1/admin/findings?auditor=lane-sweep"]);
  });

  it("findings of agent-improver are accepted", async () => {
    expect((await findings("?auditor=agent-improver")).status).toBe(200);
    expect(calls).toEqual(["/v1/admin/findings?auditor=agent-improver"]);
  });

  it("a bad auditor is 400 with no hub call", async () => {
    expect((await findings("?auditor=bogus")).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("the owner gets the newest 50 sweeps", async () => {
    expect(await (await sweeps()).json()).toEqual({ value: SWEEPS });
    expect(calls).toEqual(["/v1/admin/sweeps?limit=50"]);
  });

  it("an old hub (404) answers {value: null}", async () => {
    oldHub = true;
    expect(await (await findings()).json()).toEqual({ value: null });
    expect(await (await sweeps()).json()).toEqual({ value: null });
  });
});
