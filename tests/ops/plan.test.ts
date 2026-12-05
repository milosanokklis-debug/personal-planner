import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsplan-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const A = "acct1";
const CAL = "planner-cal@group.calendar.google.com";
const ORIGIN = "https://planner.example.com";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const NOW = "2026-11-23T14:00:00.000Z"; // Monday 09:00 New York

type GEv = { id: string; summary?: string; start: { dateTime: string }; end: { dateTime: string }; extendedProperties?: { private?: Record<string, string> } };
type Call = { method: string; url: URL; body: GEv | undefined };
let calls: Call[] = [];
let gEvents: GEv[] = [];
let nextId = 0;
let hubTasks: unknown[] = [];
let hubJobs: unknown[] = [];
let hubDown = false;
let hubGate: Promise<void> | null = null;
let calendarList: { id: string; summary: string }[] = [];

function stub() {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    const method = (init?.method ?? "GET").toUpperCase();
    const c: Call = { method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const ok = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.host === "hub.test") {
      if (hubGate) await hubGate;
      if (hubDown) throw new TypeError("fetch failed");
      if (url.pathname === "/v1/tasks") return ok(url.searchParams.get("status") === "open" ? hubTasks : []);
      if (url.pathname === "/v1/jobs") return ok(hubJobs);
      return ok({ error: "not_found", detail: "" }, 404);
    }
    const path = decodeURIComponent(url.pathname);
    if (path === "/calendar/v3/users/me/calendarList") return ok({ items: calendarList });
    if (method === "POST" && path === "/calendar/v3/calendars") return ok({ error: { code: 403 } }, 403);
    const m = path.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (m) {
      if (method === "GET") return ok({ items: gEvents }); // ignores filters on purpose: the code must filter itself
      if (method === "POST") {
        const ev = { ...(c.body as GEv), id: `gev-${++nextId}` };
        gEvents.push(ev);
        return ok(ev);
      }
      if (method === "DELETE") {
        gEvents = gEvents.filter((e) => e.id !== m[2]);
        return ok(null, 204);
      }
      if (method === "PATCH") return ok({ id: m[2] });
    }
    return ok({}, 404);
  });
}
const mutating = () => calls.filter((c) => c.url.host === "www.googleapis.com" && c.method !== "GET");
const blocks = () => db.prepare(`SELECT * FROM ops_blocks WHERE user_id=? ORDER BY "start"`).all(U) as { ref_id: string; kind: string; start: string; end: string; external_event_id: string | null }[];
const post = (body: unknown = {}, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/plan`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });
const opsEv = (id: string, start: string, end: string, taskId = "old"): GEv => ({
  id, summary: "old block", start: { dateTime: start }, end: { dateTime: end }, extendedProperties: { private: { opsScheduler: "1", opsTaskId: taskId } },
});

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, HUB);
  for (const t of ["ops_blocks", "planned_sessions", "events", "calendars", "linked_accounts", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES('s1',?,'America/New_York','{}')").run(U);
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta,status) VALUES(?,?,?,?,?,?,?,?,?,'active')",
  ).run(A, U, "google", "sub-acct1", "host@example.com", encrypt("tok"), encrypt("r"), new Date(Date.parse(NOW) + 3_600_000).toISOString(), JSON.stringify({ plannerCalendarId: CAL }));
  gEvents = [];
  nextId = 0;
  calendarList = [];
  hubDown = false;
  hubGate = null;
  hubTasks = [
    { id: "t1", source: "canvas", source_id: "c1", lane: "personal", kind: "homework", title: "Essay", url: null, due_at: "2026-11-27T22:00:00.000Z", estimate_min: 120, status: "open", important: true, meta: {} },
  ];
  hubJobs = [
    { id: "j1", lane: "work", repo: "o/r", path: ".", title: "Fix CI", prompt: "p", idempotency_key: "k", state: "ready", lease_expires_at: null, attempts: 0, pr_url: null, note: null, questions: [] },
  ];
  stub();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(HUB)) delete process.env[k];
});

describe("Plan my week", () => {
  it("AC-8.1 writes only to the stored Planner calendar", async () => {
    const { POST } = await import("@/app/api/ops/plan/route");
    const res = await POST(post());
    expect(res.status).toBe(200);
    expect(mutating().length).toBeGreaterThan(0);
    for (const c of mutating()) expect(decodeURIComponent(c.url.pathname).startsWith(`/calendar/v3/calendars/${CAL}/events`)).toBe(true);
    for (const c of calls.filter((x) => x.url.host === "www.googleapis.com")) expect(decodeURIComponent(c.url.pathname)).toContain(CAL);
  });

  it("reads only open hub jobs (open=1): the plan schedules active jobs only", async () => {
    const { POST } = await import("@/app/api/ops/plan/route");
    expect((await POST(post())).status).toBe(200);
    const lists = calls.filter((c) => c.url.host === "hub.test" && c.url.pathname === "/v1/jobs");
    expect(lists.length).toBeGreaterThan(0);
    for (const c of lists) expect(c.url.searchParams.get("open")).toBe("1");
  });

  it("AC-8.2 a second run replaces the scheduler's future events with no duplicates", async () => {
    const { POST } = await import("@/app/api/ops/plan/route");
    await POST(post());
    const firstIds = gEvents.map((e) => e.id);
    const firstCount = blocks().length;
    expect(firstCount).toBeGreaterThan(0);
    await POST(post());
    const ours = gEvents.filter((e) => e.extendedProperties?.private?.opsScheduler === "1");
    expect(ours).toHaveLength(firstCount);
    expect(blocks()).toHaveLength(firstCount);
    expect(ours.some((e) => firstIds.includes(e.id))).toBe(false);
    expect(new Set(blocks().map((b) => b.external_event_id))).toEqual(new Set(ours.map((e) => e.id)));
    const keys = ours.map((e) => `${e.start.dateTime}|${e.extendedProperties?.private?.opsTaskId ?? e.extendedProperties?.private?.opsJobId}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("AC-8.3 never deletes the planner's pushed sessions or past scheduler events", async () => {
    gEvents = [
      { id: "sess-1", summary: "Study", start: { dateTime: "2026-11-24T15:00:00.000Z" }, end: { dateTime: "2026-11-24T16:00:00.000Z" }, extendedProperties: { private: { plannerSessionId: "s1" } } },
      opsEv("past-1", "2026-11-23T13:00:00.000Z", "2026-11-23T13:45:00.000Z"),
      opsEv("future-1", "2026-11-25T15:00:00.000Z", "2026-11-25T16:00:00.000Z"),
      { id: "hand-1", summary: "made by hand", start: { dateTime: "2026-11-26T15:00:00.000Z" }, end: { dateTime: "2026-11-26T16:00:00.000Z" } },
    ];
    const { POST } = await import("@/app/api/ops/plan/route");
    expect((await POST(post())).status).toBe(200);
    const ids = gEvents.map((e) => e.id);
    expect(ids).toContain("sess-1");
    expect(ids).toContain("past-1");
    expect(ids).toContain("hand-1");
    expect(ids).not.toContain("future-1");
    const deleted = mutating().filter((c) => c.method === "DELETE").map((c) => decodeURIComponent(c.url.pathname).split("/").pop());
    expect(deleted).toEqual(["future-1"]);
  });

  it("AC-8.4 the planner's orphan sweep leaves scheduler events alone", async () => {
    gEvents = [opsEv("ops-1", "2026-11-24T15:00:00.000Z", "2026-11-24T16:00:00.000Z", "t1")];
    const { writePlannedSessions } = await import("@/lib/integrations/google/planner-calendar");
    const r = await writePlannedSessions({ id: U }, [], { db, sweep: { from: "2026-11-23T00:00:00.000Z", to: "2026-11-30T00:00:00.000Z" } });
    expect(r.status).toBe("ok");
    expect(gEvents.map((e) => e.id)).toEqual(["ops-1"]);
    expect(mutating().filter((c) => c.method === "DELETE")).toHaveLength(0);
  });

  it("AC-8.5 created events carry opsScheduler and opsTaskId or opsJobId, never plannerSessionId", async () => {
    const { POST } = await import("@/app/api/ops/plan/route");
    await POST(post());
    const created = mutating().filter((c) => c.method === "POST").map((c) => c.body!);
    expect(created.length).toBeGreaterThan(0);
    for (const b of created) {
      const p = b.extendedProperties?.private ?? {};
      expect(p.opsScheduler).toBe("1");
      expect(p.plannerSessionId).toBeUndefined();
      expect(Boolean(p.opsTaskId) !== Boolean(p.opsJobId)).toBe(true);
    }
    expect(created.some((b) => b.extendedProperties?.private?.opsTaskId === "t1")).toBe(true);
    expect(created.some((b) => b.extendedProperties?.private?.opsJobId === "j1")).toBe(true);
    expect(blocks().map((b) => b.kind).sort()).toContain("job");
  });

  it("AC-8.6 busy time: timed plan-layer events and planned sessions; not all-day or declined events", async () => {
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included) VALUES('cal1',?,?,'primary','Main',1)").run(U, A);
    const ev = (id: string, start: string, end: string, allDay: number, raw: unknown) =>
      db.prepare(`INSERT INTO events(id,user_id,source,external_id,calendar_id,title,"start","end",all_day,raw) VALUES(?,?,?,?,?,?,?,?,?,?)`)
        .run(id, U, "google", `${A}:primary:${id}`, "cal1", `Event ${id}`, start, end, allDay, JSON.stringify(raw));
    ev("busy1", "2026-11-23T14:00:00.000Z", "2026-11-23T16:00:00.000Z", 0, { organizer: { self: true } });
    ev("allday", "2026-11-24T00:00:00.000Z", "2026-11-25T00:00:00.000Z", 1, { organizer: { self: true } });
    ev("declined", "2026-11-23T18:00:00.000Z", "2026-11-23T19:00:00.000Z", 0, { attendees: [{ self: true, responseStatus: "declined" }] });
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source) VALUES('ps1',?,'Study','2026-11-23T16:00:00.000Z','2026-11-23T17:00:00.000Z','planned','agent')`).run(U);
    const { busyFor } = await import("@/lib/ops/busy");
    const busy = busyFor(db, U, "2026-11-23T00:00:00.000Z", "2026-11-30T00:00:00.000Z");
    const spans = busy.map((b) => `${b.start}|${b.end}`).sort();
    expect(spans).toEqual(["2026-11-23T14:00:00.000Z|2026-11-23T16:00:00.000Z", "2026-11-23T16:00:00.000Z|2026-11-23T17:00:00.000Z"]);

    const { POST } = await import("@/app/api/ops/plan/route");
    await POST(post());
    const first = blocks()[0];
    expect(Date.parse(first.start)).toBeGreaterThanOrEqual(Date.parse("2026-11-23T17:00:00.000Z"));
  });

  it("AC-8.7 with no Planner calendar it answers the clear error and writes nothing", async () => {
    db.prepare("UPDATE linked_accounts SET meta='{}' WHERE id=?").run(A);
    calendarList = [{ id: "primary", summary: "Me" }];
    const { POST } = await import("@/app/api/ops/plan/route");
    const res = await POST(post());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toContain('create a calendar named "Planner"');
    expect(mutating().filter((c) => c.method !== "POST" || !c.url.pathname.endsWith("/calendars"))).toHaveLength(0);
    expect(blocks()).toHaveLength(0);
  });

  it("AC-8.8 dryRun returns the blocks and writes nothing", async () => {
    gEvents = [opsEv("future-1", "2026-11-25T15:00:00.000Z", "2026-11-25T16:00:00.000Z")];
    const { POST } = await import("@/app/api/ops/plan/route");
    const res = await POST(post({ dryRun: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.dryRun).toBe(true);
    expect(body.blocks.length).toBeGreaterThan(0);
    expect(body.blocks[0]).toMatchObject({ kind: "task", ref_id: "t1" });
    expect(mutating()).toHaveLength(0);
    expect(blocks()).toHaveLength(0);
    expect(gEvents.map((e) => e.id)).toEqual(["future-1"]);
  });

  it("AC-8.9 with the hub unavailable it answers hub_unavailable and keeps existing blocks", async () => {
    db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id) VALUES('b1',?,'task','t0','Old','2026-11-25T15:00:00.000Z','2026-11-25T16:00:00.000Z',?,'future-1')`).run(U, CAL);
    gEvents = [opsEv("future-1", "2026-11-25T15:00:00.000Z", "2026-11-25T16:00:00.000Z", "t0")];
    hubDown = true;
    const { POST } = await import("@/app/api/ops/plan/route");
    const res = await POST(post());
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "hub_unavailable" });
    expect(blocks()).toHaveLength(1);
    expect(gEvents.map((e) => e.id)).toEqual(["future-1"]);
    expect(mutating()).toHaveLength(0);
  });

  it("AC-8.10 a second press while a plan is running gets 409 and nothing is written twice", async () => {
    let release!: () => void;
    hubGate = new Promise<void>((r) => (release = r));
    const { POST } = await import("@/app/api/ops/plan/route");
    const first = POST(post());
    await Promise.resolve();
    const second = await POST(post());
    expect(second.status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    const ours = gEvents.filter((e) => e.extendedProperties?.private?.opsScheduler === "1");
    expect(ours).toHaveLength(blocks().length);
    const third = await POST(post());
    expect(third.status).toBe(200);
  });

  it("AC-8.10 a foreign Origin gets 403; no session gets 401; neither plans", async () => {
    const { POST } = await import("@/app/api/ops/plan/route");
    expect((await POST(post({}, "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await POST(post())).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("AC-8.11 status counts future scheduler blocks without calling the hub for it", async () => {
    const ins = db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end") VALUES(?,?,'task','t','T',?,?)`);
    ins.run("p1", U, "2026-11-22T15:00:00.000Z", "2026-11-22T16:00:00.000Z");
    ins.run("f1", U, "2026-11-24T15:00:00.000Z", "2026-11-24T16:00:00.000Z");
    ins.run("f2", U, "2026-11-25T15:00:00.000Z", "2026-11-25T16:00:00.000Z");
    hubDown = true;
    const { GET } = await import("@/app/api/ops/status/route");
    const body = await (await GET(new Request(`${ORIGIN}/api/ops/status`))).json();
    expect(body.futureBlocks).toBe(2);
    expect(calls.filter((c) => c.url.host === "hub.test" && c.url.pathname !== "/health")).toHaveLength(0);
  });
});
