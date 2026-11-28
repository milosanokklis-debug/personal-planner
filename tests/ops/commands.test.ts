process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Command } from "@ops-hub/client";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };

const command = (over: Partial<Command>): Command => ({
  id: "c1", kind: "update", device_id: "d1", device_name: "pc", state: "pending", created_at: "2026-11-28T10:00:00.000Z",
  created_by: "service:planner", started_at: null, finished_at: null, result: null, ...over,
});

type Call = { method: string; url: string; body: unknown };
let calls: Call[] = [];
function stubHub(handler: (c: Call) => Response) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url;
    const c = { method: init?.method ?? "GET", url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    return handler(c);
  }));
}
const req = (method: string, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/commands`, { method, headers: origin ? { origin } : {} });

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("POST /api/ops/commands", () => {
  it("asks the hub to update all devices and returns the commands", async () => {
    stubHub(() => Response.json([command({ id: "c1" }), command({ id: "c2", device_id: "d2" })]));
    const { POST } = await import("@/app/api/ops/commands/route");
    const res = await POST(req("POST"));
    expect(res.status).toBe(200);
    expect(calls).toEqual([{ method: "POST", url: "https://hub.test/v1/commands", body: { kind: "update", devices: "all" } }]);
    expect((await res.json()).commands).toHaveLength(2);
  });

  it("503 when the hub is not configured", async () => {
    for (const k of Object.keys(ENV)) delete process.env[k];
    stubHub(() => Response.json([]));
    const { POST } = await import("@/app/api/ops/commands/route");
    const res = await POST(req("POST"));
    expect(res.status).toBe(503);
    expect(calls).toHaveLength(0);
  });

  it("no hub call without a session or from a foreign origin", async () => {
    stubHub(() => Response.json([]));
    const { POST, GET } = await import("@/app/api/ops/commands/route");
    expect((await POST(req("POST", "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await POST(req("POST"))).status).toBe(401);
    expect((await GET(req("GET"))).status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe("GET /api/ops/commands", () => {
  it("lists recent commands with device, state, result status and time only", async () => {
    stubHub(() => Response.json([
      command({ id: "c2", state: "done", finished_at: "2026-11-28T10:05:00.000Z", result: { status: "partial", summary: "<b>x</b>" } as Command["result"] }),
      command({ id: "c1" }),
    ]));
    const { GET } = await import("@/app/api/ops/commands/route");
    const res = await GET(req("GET"));
    expect(res.status).toBe(200);
    expect(calls[0]).toMatchObject({ method: "GET", url: "https://hub.test/v1/commands" });
    expect((await res.json()).commands).toEqual([
      { id: "c2", device: "pc", state: "done", status: "partial", at: "2026-11-28T10:05:00.000Z" },
      { id: "c1", device: "pc", state: "pending", status: null, at: "2026-11-28T10:00:00.000Z" },
    ]);
  });
});
