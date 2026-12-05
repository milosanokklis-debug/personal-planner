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
const user = (id: string) => ({ id, email: `${id}@x.test`, name: null, picture: null });

let calls: string[] = [];
let oldHub = false;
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
  oldHub = false;
  // Each test starts an hour later, so the server-side read cache of an earlier test has expired.
  clock += 3_600_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(clock);
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    calls.push(url.pathname + url.search);
    if (oldHub) return Response.json(NOT_FOUND, { status: 404 });
    if (url.pathname === "/v1/admin/health") return Response.json(healthFixture(clock));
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
