process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const PUB = Buffer.alloc(32, 7).toString("base64"); // raw 32-byte Ed25519 public key, base64

const device = (over: Partial<Device>): Device => ({
  id: "d", name: "pc", lane: "personal", public_key: PUB, created_at: "2026-11-25T00:00:00.000Z", last_heartbeat: null, ...over,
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

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("POST /api/ops/devices", () => {
  it("AC-5.1 registers name, lane and public_key with the hub and returns the device id", async () => {
    stubHub((c) => Response.json(device({ id: "dev-42", ...(c.body as object) }), { status: 201 }));
    const { POST } = await import("@/app/api/ops/devices/route");
    const body = { name: "ops-pc-agents@my-pc", lane: "personal", public_key: PUB };
    const res = await POST(req("POST", "/api/ops/devices", body));
    expect(res.status).toBe(201);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/devices", body }]);
    expect((await res.json()).id).toBe("dev-42");
  });

  it.each([
    { lane: "personal", public_key: PUB },
    { name: "pc", lane: "office", public_key: PUB },
    { name: "pc", lane: "work", public_key: "not a key" },
    { name: "pc", lane: "work", public_key: Buffer.alloc(16, 1).toString("base64") },
  ])("AC-5.1 bad input %j gets 400 and no hub call", async (b) => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/devices/route");
    const res = await POST(req("POST", "/api/ops/devices", b));
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("AC-5.1 a foreign Origin gets 403 and the hub is not called", async () => {
    stubHub(() => Response.json({}));
    const { POST } = await import("@/app/api/ops/devices/route");
    const res = await POST(req("POST", "/api/ops/devices", { name: "pc", lane: "work", public_key: PUB }, "https://evil.test"));
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });
});

describe("deviceStale", () => {
  const now = Date.parse("2026-11-25T12:00:00.000Z");
  const hb = (msAgo: number) => ({ at: new Date(now - msAgo).toISOString(), running_jobs: 0, disk_free_gb: 50 });

  it("AC-5.2 a heartbeat 4m59s old is fresh", async () => {
    const { deviceStale } = await import("@/lib/ops/devices");
    expect(deviceStale(device({ last_heartbeat: hb(299_000) }), now)).toBe(false);
  });
  it("AC-5.2 a heartbeat 5m01s old is stale", async () => {
    const { deviceStale } = await import("@/lib/ops/devices");
    expect(deviceStale(device({ last_heartbeat: hb(301_000) }), now)).toBe(true);
  });
  it("AC-5.2 no heartbeat is stale", async () => {
    const { deviceStale } = await import("@/lib/ops/devices");
    expect(deviceStale(device({ last_heartbeat: null }), now)).toBe(true);
  });
});

describe("GET /api/ops/devices", () => {
  it("AC-5.3 each device carries its last heartbeat and a stale flag", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
    const fresh = device({ id: "a", last_heartbeat: { at: "2026-11-25T11:58:00.000Z", running_jobs: 1, disk_free_gb: 40 } });
    const old = device({ id: "b", last_heartbeat: { at: "2026-11-25T11:50:00.000Z", running_jobs: 0, disk_free_gb: 40 } });
    stubHub(() => Response.json([fresh, old]));
    const { GET } = await import("@/app/api/ops/devices/route");
    const res = await GET(req("GET", "/api/ops/devices", undefined, null));
    expect(res.status).toBe(200);
    const { devices } = await res.json();
    expect(devices).toEqual([{ ...fresh, stale: false }, { ...old, stale: true }]);
    expect(calls).toEqual([{ method: "GET", url: "https://hub.test/v1/devices", body: undefined }]);
  });

  it("AC-5.3 no session gets 401 and the hub is not called", async () => {
    h.user = null;
    stubHub(() => Response.json([]));
    const { GET } = await import("@/app/api/ops/devices/route");
    expect((await GET(req("GET", "/api/ops/devices", undefined, null))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
