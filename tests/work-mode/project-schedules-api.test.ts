process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { HubError, type Project } from "@ops-hub/client";
import type { PersonClient } from "@/lib/ops/hub";

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  send: vi.fn(),
  opts: [] as unknown[],
  failure: null as null | { ok: false; reason: "hub_error"; status: number; error: string; detail: string },
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", async (actual) => ({
  ...(await actual<typeof import("@/lib/ops/hub")>()),
  withHub: async (fn: (c: unknown, send: unknown) => Promise<unknown>, opts?: unknown) => {
    h.opts.push(opts);
    return h.failure ?? { ok: true, value: await fn({}, h.send) };
  },
}));

import { fetchProjectPage } from "@/lib/ops/projects";

const ORIGIN = "https://planner.example.com";
const ROW = { id: "s1", project_id: "P1", cadence: "daily", at_hhmm: "09:00", weekday: null, title: "Deps", prompt: "Bump deps", next_run_at: "2026-12-22T14:00:00Z", ended_at: null };
const req = (method: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/projects/P1/schedules`, { method, headers: { origin, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const list = () => import("@/app/api/ops/projects/[id]/schedules/route");
const one = () => import("@/app/api/ops/projects/[id]/schedules/[sid]/route");
const P = { params: Promise.resolve({ id: "P1" }) };
const S = { params: Promise.resolve({ id: "P1", sid: "s1" }) };
const DAILY = { cadence: "daily", at_hhmm: "09:00", title: "Deps", prompt: "Bump deps" };

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  h.send = vi.fn(async () => ROW);
  h.opts = [];
  h.failure = null;
});

describe("project schedule routes", () => {
  it("GET and POST call the hub's /projects/:id/schedules with the same method and body", async () => {
    h.send.mockResolvedValueOnce([ROW]);
    const got = await (await list()).GET(req("GET"), P);
    expect(await got.json()).toEqual([ROW]);
    expect(h.send).toHaveBeenLastCalledWith("GET", "/projects/P1/schedules");
    const weekly = { cadence: "weekly", weekday: "mon", at_hhmm: "09:30", title: "Report", prompt: "Write the weekly report" };
    const posted = await (await list()).POST(req("POST", weekly), P);
    expect(posted.status).toBe(201);
    expect(h.send).toHaveBeenLastCalledWith("POST", "/projects/P1/schedules", weekly);
    await (await list()).POST(req("POST", DAILY), P);
    expect(h.send).toHaveBeenLastCalledWith("POST", "/projects/P1/schedules", DAILY);
  });

  it("PATCH and DELETE call /projects/:id/schedules/:sid", async () => {
    const r = await (await one()).PATCH(req("PATCH", { at_hhmm: "10:15" }), S);
    expect(r.status).toBe(200);
    expect(h.send).toHaveBeenLastCalledWith("PATCH", "/projects/P1/schedules/s1", { at_hhmm: "10:15" });
    await (await one()).DELETE(req("DELETE"), S);
    expect(h.send).toHaveBeenLastCalledWith("DELETE", "/projects/P1/schedules/s1");
  });

  it("a bad origin is 403 and no session 401, before the hub", async () => {
    expect((await (await list()).POST(req("POST", DAILY, "https://evil.test"), P)).status).toBe(403);
    expect((await (await one()).DELETE(req("DELETE", undefined, "https://evil.test"), S)).status).toBe(403);
    h.user = null;
    expect((await (await list()).GET(req("GET"), P)).status).toBe(401);
    expect((await (await one()).PATCH(req("PATCH", { title: "x" }), S)).status).toBe(401);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("weekly with no weekday, a time not HH:MM or a missing title is 400 before the hub", async () => {
    for (const body of [{ ...DAILY, cadence: "weekly" }, { ...DAILY, at_hhmm: "9:00" }, { ...DAILY, at_hhmm: "24:00" }, { ...DAILY, title: "" }, { ...DAILY, cadence: "hourly" }]) {
      expect((await (await list()).POST(req("POST", body), P)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await (await one()).PATCH(req("PATCH", { at_hhmm: "9am" }), S)).status).toBe(400);
    expect(h.send).not.toHaveBeenCalled();
  });

  it("a hub 409 passes through", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.failure = { ok: false, reason: "hub_error", status: 409, error: "bad_state", detail: "a done project takes no schedule" };
    const r = await (await list()).POST(req("POST", DAILY), P);
    expect(r.status).toBe(409);
    expect(await r.json()).toEqual({ error: "bad_state" });
  });
});

describe("project page loader", () => {
  const client = (send: () => Promise<unknown>) => ({
    getProject: vi.fn(async () => ({ id: "P1", lane: "work" }) as unknown as Project),
    getSettings: vi.fn(async () => ({})),
    runSummary: vi.fn(async () => ({})),
    getUsageWindows: vi.fn(async () => []),
  }) as unknown as PersonClient;

  it("returns the project's schedules, and an empty list when the hub has none (404)", async () => {
    const send = vi.fn(async () => [ROW]);
    expect((await fetchProjectPage(client(send), "P1", send as never)).schedules).toEqual([ROW]);
    expect(send).toHaveBeenCalledWith("GET", "/projects/P1/schedules");
    const missing = vi.fn(async () => { throw new HubError(404, "not_found", ""); });
    expect((await fetchProjectPage(client(missing), "P1", missing as never)).schedules).toEqual([]);
  });

  it("a hub failure on schedules still loads the page, with schedules null (not loaded)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const down = vi.fn(async () => { throw new HubError(500, "internal", ""); });
    expect((await fetchProjectPage(client(down), "P1", down as never)).schedules).toBeNull();
    expect(err).toHaveBeenCalled();
  });
});

describe("a repeating job's priority", () => {
  it("goes to the hub on add and on edit", async () => {
    await (await list()).POST(req("POST", { ...DAILY, priority: 0 }), P);
    expect(h.send).toHaveBeenLastCalledWith("POST", "/projects/P1/schedules", { ...DAILY, priority: 0 });
    await (await one()).PATCH(req("PATCH", { priority: 3 }), S);
    expect(h.send).toHaveBeenLastCalledWith("PATCH", "/projects/P1/schedules/s1", { priority: 3 });
  });
  it("that is not 0 to 3 is 400 before the hub", async () => {
    for (const priority of [4, -1, "high", null]) {
      expect((await (await list()).POST(req("POST", { ...DAILY, priority }), P)).status, String(priority)).toBe(400);
      expect((await (await one()).PATCH(req("PATCH", { priority }), S)).status, String(priority)).toBe(400);
    }
    expect(h.send).not.toHaveBeenCalled();
  });
});
