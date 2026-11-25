import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
type Ev = { id: number; at: string; actor: string; type: string; subject_id: string; data: Record<string, unknown> };
let events: Ev[] = [];
let queries: URLSearchParams[] = [];
let devicesDown = false;

const ev = (id: number, type: string, actor: string, subject_id = `s${id}`, data: Record<string, unknown> = {}): Ev =>
  ({ id, at: new Date(Date.UTC(2026, 10, 24, 12, 0, id)).toISOString(), actor, type, subject_id, data });
const req = (q = "") => new Request(`${ORIGIN}/api/ops/activity${q}`, { headers: { origin: ORIGIN } });

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, HUB);
  events = [];
  queries = [];
  devicesDown = false;
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-25T12:00:00.000Z"));
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v1/events") {
      queries.push(url.searchParams);
      const since = url.searchParams.get("since") ?? "0";
      const type = url.searchParams.get("type");
      const after = /^\d+$/.test(since) ? (e: Ev) => e.id > Number(since) : (e: Ev) => e.at > since;
      return ok(events.filter((e) => after(e) && (!type || e.type === type)).slice(0, 1000));
    }
    if (url.pathname === "/v1/devices") {
      if (devicesDown) return ok({ error: "x", detail: "" }, 500);
      return ok([{ id: "d1", name: "Desk PC", lane: "personal", public_key: "k", created_at: "2026-11-01T00:00:00.000Z", last_heartbeat: null }]);
    }
    return ok({ error: "not_found", detail: "" }, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  for (const k of Object.keys(HUB)) delete process.env[k];
});

describe("activity", () => {
  it("AC-11.1 events come newest first with a one-line text, the time and the actor, devices by name", async () => {
    events = [
      ev(1, "task.progress", "person:u1@x.test", "t1", { answer: "partly" }),
      ev(2, "job.completed", "device:d1", "j1"),
      ev(3, "replan.requested", "hub", "t1", { task_id: "t1", reason: "partly" }),
      ev(4, "something.new", "device:d9", "x4"),
    ];
    const { GET } = await import("@/app/api/ops/activity/route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    const b = (await res.json()) as { events: Record<string, unknown>[]; older: number | null };
    expect(b.events.map((e) => e.id)).toEqual([4, 3, 2, 1]);
    expect(b.events[0]).toMatchObject({ type: "something.new", actor: "device:d9", actor_label: "device d9", at: events[3].at });
    expect(b.events[2]).toMatchObject({ actor: "device:d1", actor_label: "Desk PC" });
    expect(b.events[3]).toMatchObject({ actor_label: "u1@x.test" });
    expect(b.events[1].actor_label).toBe("hub");
    for (const e of b.events) {
      expect(typeof e.text).toBe("string");
      expect(e.text).not.toContain("\n");
      expect((e.text as string).length).toBeGreaterThan(0);
    }
    expect(b.events[3].text).toContain("partly");
    expect(b.events[0].text).toContain("something.new");
    // the same events always give the same text
    const again = (await (await GET(req())).json()) as typeof b;
    expect(again.events.map((e) => e.text)).toEqual(b.events.map((e) => e.text));
    const since = queries[0].get("since")!;
    expect(Date.parse(since)).toBeLessThan(Date.parse("2026-11-25T12:00:00.000Z"));
    h.user = null;
    expect((await GET(req())).status).toBe(401);
  });

  it("AC-11.1 with the device list down the actor shows its id", async () => {
    devicesDown = true;
    events = [ev(1, "job.completed", "device:d1", "j1")];
    const { GET } = await import("@/app/api/ops/activity/route");
    const b = (await (await GET(req())).json()) as { events: Record<string, unknown>[] };
    expect(b.events[0]).toMatchObject({ actor: "device:d1", actor_label: "device d1" });
  });

  it("AC-11.2 the first page is at most 100 events, newest first, with an older cursor", async () => {
    events = Array.from({ length: 250 }, (_, i) => ev(i + 1, "task.updated", "hub"));
    const { GET } = await import("@/app/api/ops/activity/route");
    const b = (await (await GET(req())).json()) as { events: { id: number }[]; older: number | null };
    expect(b.events).toHaveLength(100);
    expect(b.events[0].id).toBe(250);
    expect(b.events.at(-1)!.id).toBe(151);
    expect(b.older).toBe(151);
  });

  it("AC-11.2 ?before=<id> asks the hub since before-101 and returns only older ids, at most 100", async () => {
    events = Array.from({ length: 1500 }, (_, i) => ev(i + 1, i % 2 ? "task.updated" : "job.created", "hub"));
    const { GET } = await import("@/app/api/ops/activity/route");
    const b = (await (await GET(req("?before=500"))).json()) as { events: { id: number }[]; older: number | null };
    expect(queries.at(-1)!.get("since")).toBe("399");
    expect(b.events.map((e) => e.id)).toEqual(Array.from({ length: 100 }, (_, i) => 499 - i));
    expect(b.older).toBe(400);
    const t = (await (await GET(req("?before=500&type=job.created"))).json()) as { events: { id: number; type: string }[]; older: number | null };
    expect(queries.at(-1)!.get("type")).toBe("job.created");
    expect(t.events.length).toBeLessThanOrEqual(100);
    expect(t.events.every((e) => e.type === "job.created" && e.id < 500 && e.id > 399)).toBe(true);
    expect(t.older).toBe(400);
    const first = (await (await GET(req("?before=50"))).json()) as { events: { id: number }[]; older: number | null };
    expect(queries.at(-1)!.get("since")).toBe("0");
    expect(first.events).toHaveLength(49);
    expect(first.older).toBeNull();
  });

  it("AC-11.2 a bad before or type is 400 with no hub call", async () => {
    const { GET } = await import("@/app/api/ops/activity/route");
    for (const q of ["?before=abc", "?before=0", "?before=-3", "?type=Bad Type", `?type=${"a".repeat(65)}`]) expect((await GET(req(q))).status, q).toBe(400);
    expect(queries).toHaveLength(0);
  });
});
