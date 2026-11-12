import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
type Dt = { dateTime: string };
type Row = {
  summary: string;
  start: Dt;
  end: Dt;
  extendedProperties: { private: { plannerSessionId: string } };
  [k: string]: unknown;
};
const FX = join(__dirname, "fixtures/google/calendar");
const fx = (n: string) => JSON.parse(readFileSync(join(FX, `${n}.json`), "utf8"));
const U = "u1";
const A = "acct1";
const NEW_CAL = "c_newplanner@group.calendar.google.com";
const OLD_CAL = "c_planner456@group.calendar.google.com";

type Call = { method: string; url: URL; body: Row; headers: Headers };
let calls: Call[] = [];
type Reply = { status?: number; body?: unknown } | undefined;
let nextEv = 0;
let plannerEvents: Row[] = [];
function stub(over?: (c: Call) => Reply) {
  calls = [];
  nextEv = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const c: Call = { method: (init?.method ?? "GET").toUpperCase(), url: new URL(raw), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const path = decodeURIComponent(c.url.pathname);
    let r: Reply = over?.(c);
    if (!r) {
      if (c.method === "GET" && path === "/calendar/v3/users/me/calendarList") r = { body: { items: [] } };
      else if (c.method === "POST" && path === "/calendar/v3/calendars") r = { body: fx("planner-calendar-created") };
      else if (c.method === "POST" && /\/events$/.test(path)) r = { body: { id: `gev-new-${++nextEv}` } };
      else if (c.method === "PATCH") r = { body: { id: path.split("/").pop() } };
      else if (c.method === "DELETE") r = { status: 204 };
      else if (c.method === "GET" && /\/events$/.test(path)) r = { body: { items: plannerEvents } };
      else r = { status: 404, body: {} };
    }
    const st = r.status ?? 200;
    return new Response(st === 204 ? null : JSON.stringify(r.body ?? {}), { status: st, headers: { "content-type": "application/json" } });
  });
}
const by = (m: string, re?: RegExp) => calls.filter((c) => c.method === m && (!re || re.test(decodeURIComponent(c.url.pathname))));
const session = (id: string) => db.prepare("SELECT * FROM planned_sessions WHERE id=? AND user_id=?").get(id, U) as Row;
const meta = (id = A) => JSON.parse((db.prepare("SELECT meta FROM linked_accounts WHERE id=? AND user_id=?").get(id, U) as { meta: string }).meta);
const T = (h: number) => `2026-03-12T${String(h).padStart(2, "0")}:00:00.000Z`;
function addSession(id: string, h: number, status = "planned", ext: string | null = null, user = U) {
  db.prepare("INSERT INTO planned_sessions(id,user_id,title,start,end,status,external_event_id) VALUES(?,?,?,?,?,?,?)").run(id, user, `Study ${id}`, T(h), T(h + 1), status, ext);
  return { id, title: `Study ${id}`, start: T(h), end: T(h + 1), status, external_event_id: ext };
}
const write = async (sessions: { id: string; title: string; start: string; end: string }[]) =>
  (await import("@/lib/integrations/google/planner-calendar")).writePlannedSessions(
    { id: U },
    sessions.map(({ id, title, start, end }) => ({ id, title, start, end })),
    { db },
  );

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "pcal-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
afterEach(() => vi.unstubAllGlobals());

async function seedAccount(id: string, createdAt: string, meta = "{}") {
  const { encrypt } = await import("@/lib/crypto");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
  ).run(id, U, "google", `sub-${id}`, `${id}@example.com`, encrypt(`tok-${id}`), encrypt("r"), new Date(Date.now() + 3_600_000).toISOString(), meta, createdAt);
}
beforeEach(() => {
  for (const t of ["planned_sessions", "events", "calendars", "linked_accounts", "user_settings", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@example.com");
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u2", "sub-u2", "u2@example.com");
  plannerEvents = [];
});

describe("AC-5.5 writePlannedSessions", () => {
  it("AC-5.5 returns skipped without a Google account and makes no calls", async () => {
    stub();
    const s = addSession("s1", 9);
    const r = await write([s]);
    expect(r.status).toBe("skipped");
    expect(calls).toHaveLength(0);
  });

  it("AC-5.5 creates the Planner calendar once, saves its id, inserts events with plannerSessionId and saves external_event_id", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z");
    stub();
    const s1 = addSession("s1", 9);
    const s2 = addSession("s2", 11);
    const r = await write([s1, s2]);
    expect(r).toMatchObject({ status: "ok", created: 2, updated: 0, deleted: 0 });
    expect(r.errors).toEqual([]);
    const cc = by("POST", /^\/calendar\/v3\/calendars$/);
    expect(cc).toHaveLength(1);
    expect(cc[0].body.summary).toBe("Planner");
    expect(meta().plannerCalendarId).toBe(NEW_CAL);
    const ins = by("POST", /\/events$/);
    expect(ins).toHaveLength(2);
    expect(decodeURIComponent(ins[0].url.pathname)).toBe(`/calendar/v3/calendars/${NEW_CAL}/events`);
    expect(ins.map((c) => c.body.extendedProperties.private.plannerSessionId).sort()).toEqual(["s1", "s2"]);
    expect(ins[0].body.summary).toBe("Study s1");
    const bs = (id: string) => ins.find((c) => c.body.extendedProperties.private.plannerSessionId === id)!.body;
    expect(bs("s1").start.dateTime).toBe(T(9));
    expect(bs("s1").end.dateTime).toBe(T(10));
    expect(bs("s2").start.dateTime).toBe(T(11));
    expect(bs("s2").end.dateTime).toBe(T(12));
    expect(session("s1").external_event_id).toBe("gev-new-1");
    expect(session("s2").external_event_id).toBe("gev-new-2");
    // second call reuses the stored calendar id
    calls.length = 0;
    await write([session("s1") as never, session("s2") as never]);
    expect(by("POST", /^\/calendar\/v3\/calendars$/)).toHaveLength(0);
  });

  it("AC-5.5 uses the stored plannerCalendarId and does not create a calendar", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub();
    const r = await write([addSession("s1", 9)]);
    expect(r.created).toBe(1);
    expect(by("POST", /^\/calendar\/v3\/calendars$/)).toHaveLength(0);
    expect(decodeURIComponent(by("POST", /\/events$/)[0].url.pathname)).toBe(`/calendar/v3/calendars/${OLD_CAL}/events`);
  });

  it("AC-5.5 finds an existing calendar named Planner instead of creating one", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z");
    stub((c) => (c.method === "GET" && c.url.pathname === "/calendar/v3/users/me/calendarList" ? { body: { items: [{ id: OLD_CAL, summary: "Planner" }] } } : undefined));
    await write([addSession("s1", 9)]);
    expect(by("POST", /^\/calendar\/v3\/calendars$/)).toHaveLength(0);
    expect(meta().plannerCalendarId).toBe(OLD_CAL);
  });

  it("AC-5.5 patches changed sessions that already have an event", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub();
    const s = addSession("s1", 9, "planned", "gev-1");
    const same = addSession("s2", 14, "planned", "gev-2");
    plannerEvents = [
      { id: "gev-1", summary: "Old title", start: { dateTime: T(8) }, end: { dateTime: T(9) }, extendedProperties: { private: { plannerSessionId: "s1" } } },
      { id: "gev-2", summary: "Study s2", start: { dateTime: T(14) }, end: { dateTime: T(15) }, extendedProperties: { private: { plannerSessionId: "s2" } } },
    ];
    const r = await write([s, same]);
    expect(r).toMatchObject({ status: "ok", created: 0, updated: 1, deleted: 0 });
    expect(by("PATCH", /\/events\/gev-2$/)).toHaveLength(0);
    expect(by("PATCH")).toHaveLength(1);
    const p = by("PATCH", /\/events\/gev-1$/);
    expect(p).toHaveLength(1);
    expect(p[0].body.summary).toBe("Study s1");
    expect(p[0].body.start.dateTime).toBe(T(9));
    expect(p[0].body.end.dateTime).toBe(T(10));
    expect(by("POST", /\/events$/)).toHaveLength(0);
  });

  it("AC-5.5 a 404 on PATCH recreates the event and saves the new external_event_id", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub((c) => (c.method === "PATCH" ? { status: 404, body: {} } : undefined));
    const s = addSession("s1", 9, "planned", "gev-1");
    const r = await write([s]);
    expect(r).toMatchObject({ status: "ok", created: 0, updated: 1 });
    expect(by("POST", /\/events$/)).toHaveLength(1);
    expect(session("s1").external_event_id).toBe("gev-new-1");
  });

  it("AC-5.5 pages calendarList to find the Planner calendar", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z");
    stub((c) => {
      if (c.method === "GET" && c.url.pathname.endsWith("/calendarList")) {
        return c.url.searchParams.get("pageToken") === "p2"
          ? { body: { items: [{ id: OLD_CAL, summary: "Planner" }] } }
          : { body: { items: [{ id: "x", summary: "Other" }], nextPageToken: "p2" } };
      }
    });
    await write([addSession("s1", 9)]);
    expect(meta().plannerCalendarId).toBe(OLD_CAL);
    expect(by("POST", /^\/calendar\/v3\/calendars$/)).toHaveLength(0);
  });

  it("AC-5.5 deletes the Google event for sessions skipped in the DB and clears external_event_id", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub();
    addSession("s1", 9, "skipped", "gev-1");
    const s2 = addSession("s2", 9, "planned", "gev-2");
    plannerEvents = [
      { id: "gev-1", summary: "Study s1", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "s1" } } },
      { id: "gev-2", summary: "Study s2", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "s2" } } },
    ];
    const r = await write([s2]);
    expect(r).toMatchObject({ status: "ok", created: 0, updated: 0, deleted: 1 });
    expect(by("DELETE", /\/events\/gev-1$/)).toHaveLength(1);
    expect(session("s1").external_event_id).toBeNull();
  });

  it("AC-5.5 lists the span and deletes orphan events only", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    const s = addSession("s1", 9, "planned", "gev-1");
    addSession("other", 15, "planned", "gev-other", "u2");
    plannerEvents = [
      { id: "gev-1", summary: "Study s1", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "s1" } } },
      { id: "gev-orphan", summary: "Gone", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "deleted-session" } } },
      { id: "gev-foreign", summary: "Other user's", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "other" } } },
    ];
    stub();
    const r = await write([s]);
    const list = by("GET", /\/events$/)[0];
    expect(list.url.searchParams.get("timeMin")).toBe(T(9));
    expect(list.url.searchParams.get("timeMax")).toBe(T(10));
    const dels = by("DELETE").map((c) => c.url.pathname.split("/").pop());
    expect(dels).toContain("gev-orphan");
    expect(dels).toContain("gev-foreign");
    expect(dels).not.toContain("gev-1");
    expect(r.deleted).toBe(2);
    expect(by("PATCH")).toHaveLength(0);
    expect(r.updated).toBe(0);
  });

  it("AC-5.5 hosts on user_settings sync.plannerAccountId, else the first account by created_at", async () => {
    await seedAccount("late", "2026-02-01T00:00:00.000Z");
    await seedAccount("early", "2026-01-01T00:00:00.000Z");
    stub();
    await write([addSession("s1", 9)]);
    expect(meta("early").plannerCalendarId).toBe(NEW_CAL);
    expect(meta("late").plannerCalendarId).toBeUndefined();
    db.prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES('us1',?,?)").run(U, JSON.stringify({ sync: { plannerAccountId: "late" } }));
    stub();
    await write([addSession("s2", 11)]);
    expect(meta("late").plannerCalendarId).toBe(NEW_CAL);
    const post = by("POST", /\/events$/)[0];
    expect(decodeURIComponent(post.url.pathname)).toBe(`/calendar/v3/calendars/${NEW_CAL}/events`);
    expect(post.headers.get("authorization")).toBe("Bearer tok-late");
  });

  it("AC-5.5 returns status error on API failure without throwing", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub((c) => (c.method === "POST" && /\/events$/.test(c.url.pathname) ? { status: 403, body: { error: { code: 403, message: "forbidden" } } } : undefined));
    const s = addSession("s1", 9);
    const r = await write([s]);
    expect(by("POST", /\/events$/)).toHaveLength(1);
    expect(r.status).toBe("error");
    expect(Array.isArray(r.errors) && r.errors.length > 0).toBe(true);
    expect(session("s1").external_event_id).toBeNull();
  });
});
