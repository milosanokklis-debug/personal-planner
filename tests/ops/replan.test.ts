import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsreplan-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const A = "acct1";
const CAL = "planner-cal@group.calendar.google.com";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const NOW = "2026-11-23T14:00:00.000Z"; // Monday 09:00 New York
const TZ = "America/New_York";
const DUE = "2026-11-27T22:00:00.000Z";

type GEv = { id: string; summary?: string; start: { dateTime: string }; end: { dateTime: string }; extendedProperties?: { private?: Record<string, string> } };
type Call = { method: string; url: URL; body: Record<string, unknown> | undefined };
let calls: Call[] = [];
let gEvents: GEv[] = [];
let nextId = 0;
let hubTasks: Record<string, unknown>[] = [];
let scheduleFails = false;

const task = (id: string, estimate_min: number) =>
  ({ id, source: "manual", source_id: id, lane: "personal", kind: "personal", title: `Task ${id}`, url: null, due_at: DUE, estimate_min, status: "open", important: false, meta: {} });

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
      if (url.pathname === "/v1/tasks") return ok(url.searchParams.get("status") === "open" ? hubTasks : []);
      if (url.pathname === "/v1/jobs") return ok([]);
      if (url.pathname === "/v1/schedule" && method === "PUT")
        return scheduleFails ? ok({ error: "internal", detail: "" }, 500) : ok({ blocks: 0, events: 0, synced_at: NOW });
      return ok({ error: "not_found", detail: "" }, 404);
    }
    const path = decodeURIComponent(url.pathname);
    const m = path.match(/^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (m) {
      if (method === "GET") return ok({ items: gEvents });
      if (method === "POST") {
        const ev = { ...(c.body as unknown as GEv), id: `gnew-${++nextId}` };
        gEvents.push(ev);
        return ok(ev);
      }
      if (method === "DELETE") {
        gEvents = gEvents.filter((e) => e.id !== m[2]);
        return ok(null, 204);
      }
      if (method === "PATCH") {
        const ev = gEvents.find((e) => e.id === m[2]);
        if (!ev) return ok({ error: { code: 404 } }, 404);
        if (ev) Object.assign(ev, c.body);
        return ok(ev ?? { id: m[2] });
      }
    }
    return ok({}, 404);
  });
}
const googleMutations = () => calls.filter((c) => c.url.host === "www.googleapis.com" && c.method !== "GET");
const touched = (eventId: string) => googleMutations().filter((c) => decodeURIComponent(c.url.pathname).endsWith(`/events/${eventId}`));
const rows = () => db.prepare(`SELECT kind, ref_id, "start", "end", external_event_id FROM ops_blocks WHERE user_id=? ORDER BY "start"`).all(U) as { kind: string; ref_id: string; start: string; end: string; external_event_id: string }[];
const localDate = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const overlaps = (a: { start: string; end: string }, s: string, e: string) => Date.parse(a.start) < Date.parse(e) && Date.parse(s) < Date.parse(a.end);

/** A scheduler block both on Google and in ops_blocks. */
function seedBlock(eventId: string, ref: string, start: string, end: string) {
  gEvents.push({ id: eventId, summary: `Task ${ref}`, start: { dateTime: start }, end: { dateTime: end }, extendedProperties: { private: { opsScheduler: "1", opsTaskId: ref } } });
  db.prepare(`INSERT INTO ops_blocks(id,user_id,kind,ref_id,title,"start","end",calendar_id,external_event_id) VALUES(?,?,'task',?,?,?,?,?,?)`)
    .run(`row-${eventId}`, U, ref, `Task ${ref}`, start, end, CAL, eventId);
}
function setGoals(dailyCeilingHours: number) {
  const all = { start: "09:00", end: "17:00" };
  const goals = { workingHours: { mon: all, tue: all, wed: all, thu: all, fri: all, sat: null, sun: null }, protected: [], dailyCeilingHours };
  db.prepare("UPDATE user_settings SET prefs=? WHERE user_id=?").run(JSON.stringify({ ops: { schedule: goals } }), U);
}

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(NOW));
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
  scheduleFails = false;
  setGoals(16);
  // A: Mon 10:00-11:30 and Tue 09:00-10:30 (180 min); B: Mon 12:00-13:30 (90 min). New York times.
  seedBlock("ga1", "A", "2026-11-23T15:00:00.000Z", "2026-11-23T16:30:00.000Z");
  seedBlock("ga2", "A", "2026-11-24T14:00:00.000Z", "2026-11-24T15:30:00.000Z");
  seedBlock("gb1", "B", "2026-11-23T17:00:00.000Z", "2026-11-23T18:30:00.000Z");
  hubTasks = [task("A", 180), task("B", 90)];
  stub();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const k of Object.keys(HUB)) delete process.env[k];
});

const replan = async (taskId: string) => {
  const { runReplan } = await import("@/lib/ops/replan");
  return runReplan(db, { id: U }, { taskId, reason: "partly", now: new Date(NOW) });
};

describe("minimal-move replan", () => {
  it("AC-4.1 fewer minutes left: only the task's latest surplus block goes; the other task is not touched", async () => {
    hubTasks = [task("A", 90), task("B", 90)];
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(googleMutations().map((c) => c.method)).toEqual(["DELETE"]);
    expect(touched("ga2")).toHaveLength(1);
    expect(touched("ga1")).toHaveLength(0);
    expect(touched("gb1")).toHaveLength(0);
    expect(rows().map((x) => x.external_event_id)).toEqual(["ga1", "gb1"]);
  });

  it("AC-4.2 more minutes needed: one new block, today, and nothing else changes", async () => {
    hubTasks = [task("A", 240), task("B", 90)];
    const r = await replan("A");
    expect(r.status).toBe("ok");
    const muts = googleMutations();
    expect(muts.map((c) => c.method)).toEqual(["POST"]);
    const created = rows().filter((x) => !["ga1", "ga2", "gb1"].includes(x.external_event_id));
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ kind: "task", ref_id: "A" });
    expect(localDate(created[0].start)).toBe("2026-11-23");
    expect((Date.parse(created[0].end) - Date.parse(created[0].start)) / 60_000).toBe(60);
    for (const other of rows().filter((x) => x.external_event_id !== created[0].external_event_id)) expect(overlaps(created[0], other.start, other.end)).toBe(false);
  });

  it("AC-4.3 today full: the new block goes later in the week, still with no other change", async () => {
    setGoals(3); // Monday already holds 180 minutes of blocks
    hubTasks = [task("A", 240), task("B", 90)];
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(googleMutations().map((c) => c.method)).toEqual(["POST"]);
    const created = rows().filter((x) => !["ga1", "ga2", "gb1"].includes(x.external_event_id));
    expect(created).toHaveLength(1);
    expect(localDate(created[0].start) > "2026-11-23").toBe(true);
    expect(Date.parse(created[0].end)).toBeLessThanOrEqual(Date.parse(DUE));
  });

  it("AC-4.4 a kept block of another task that now overlaps busy time is moved in place (PATCH, same id)", async () => {
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source) VALUES('ps1',?,'Dentist','2026-11-23T17:30:00.000Z','2026-11-23T18:00:00.000Z','planned','agent')`).run(U);
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(googleMutations().map((c) => c.method)).toEqual(["PATCH"]);
    expect(touched("gb1").map((c) => c.method)).toEqual(["PATCH"]);
    const b1 = rows().find((x) => x.external_event_id === "gb1")!;
    expect(overlaps(b1, "2026-11-23T17:30:00.000Z", "2026-11-23T18:00:00.000Z")).toBe(false);
    expect((Date.parse(b1.end) - Date.parse(b1.start)) / 60_000).toBe(90);
    expect(rows().map((x) => x.external_event_id).sort()).toEqual(["ga1", "ga2", "gb1"]);
  });

  it("AC-4.4 a block to move whose Google event is gone is dropped locally, and the replan still succeeds", async () => {
    gEvents = gEvents.filter((e) => e.id !== "gb1"); // deleted by hand in Google
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source) VALUES('ps1',?,'Dentist','2026-11-23T17:30:00.000Z','2026-11-23T18:00:00.000Z','planned','agent')`).run(U);
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(rows().map((x) => x.external_event_id).sort()).toEqual(["ga1", "ga2"]);
    expect(touched("ga1")).toHaveLength(0);
  });

  it("AC-4.1 a small surplus shortens the latest block instead of deleting and recreating", async () => {
    hubTasks = [task("A", 100), task("B", 90)];
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(googleMutations().map((c) => c.method)).toEqual(["PATCH"]);
    expect(touched("ga2").map((c) => c.method)).toEqual(["PATCH"]);
    const a2 = rows().find((x) => x.external_event_id === "ga2")!;
    expect((Date.parse(a2.end) - Date.parse(a2.start)) / 60_000).toBe(15);
  });

  it("AC-4.1 a task without an estimate keeps its blocks", async () => {
    hubTasks = [{ ...task("A", 0), estimate_min: null }, task("B", 90)];
    const r = await replan("A");
    expect(r.status).toBe("ok");
    expect(googleMutations()).toHaveLength(0);
  });

  it("AC-4.5 the plan is pushed to the hub with PUT /v1/schedule after a replan", async () => {
    db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,source) VALUES('ps2',?,'Reading','2026-11-25T20:00:00.000Z','2026-11-25T21:00:00.000Z','planned','agent')`).run(U);
    hubTasks = [task("A", 90), task("B", 90)];
    await replan("A");
    const put = calls.find((c) => c.url.host === "hub.test" && c.url.pathname === "/v1/schedule" && c.method === "PUT");
    expect(put).toBeDefined();
    const body = put!.body as { from: string; to: string; blocks: Record<string, unknown>[]; events: Record<string, unknown>[] };
    expect(Date.parse(body.from)).toBeLessThanOrEqual(Date.parse(NOW));
    expect(Date.parse(body.to) - Date.parse(body.from)).toBeLessThanOrEqual(31 * 86_400_000);
    expect(Date.parse(body.to)).toBeGreaterThanOrEqual(Date.parse(NOW) + 7 * 86_400_000);
    expect(body.blocks).toEqual(expect.arrayContaining([
      { id: "ga1", start_at: "2026-11-23T15:00:00.000Z", end_at: "2026-11-23T16:30:00.000Z", title: "Task A", task_ids: ["A"], job_id: null },
      { id: "gb1", start_at: "2026-11-23T17:00:00.000Z", end_at: "2026-11-23T18:30:00.000Z", title: "Task B", task_ids: ["B"], job_id: null },
    ]));
    expect(body.blocks.find((b) => b.id === "ga2")).toBeUndefined();
    expect(body.events).toEqual(expect.arrayContaining([{ start_at: "2026-11-25T20:00:00.000Z", end_at: "2026-11-25T21:00:00.000Z", title: "Reading" }]));
    for (const it of [...body.blocks, ...body.events]) {
      expect(Date.parse(it.start_at as string)).toBeGreaterThanOrEqual(Date.parse(body.from));
      expect(Date.parse(it.start_at as string)).toBeLessThan(Date.parse(body.to));
    }
  });

  it("AC-4.5 Plan my week also pushes the schedule, and a hub failure there does not fail it", async () => {
    scheduleFails = true;
    const { runPlanWeek } = await import("@/lib/ops/plan");
    const r = await runPlanWeek(db, { id: U }, { now: new Date(NOW) });
    expect(r.status).toBe("ok");
    expect(calls.some((c) => c.url.host === "hub.test" && c.url.pathname === "/v1/schedule" && c.method === "PUT")).toBe(true);
    const r2 = await replan("A");
    expect(r2.status).toBe("ok");
  });
});
