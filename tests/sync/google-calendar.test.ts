import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
type Row = { external_id: string; raw: string; [k: string]: unknown };
const FX = join(__dirname, "fixtures/google/calendar");
const fx = (n: string) => JSON.parse(readFileSync(join(FX, `${n}.json`), "utf8"));

const NOW = new Date("2026-03-10T12:00:00.000Z");
const U = "u1";
const A = "acct1";
const PRIMARY = "ada@example.com";
const SCHOOL = "c_school123@group.calendar.google.com";
const PLANNER = "c_planner456@group.calendar.google.com";
const GYM = "c_gym789@group.calendar.google.com";

type Call = { url: URL; init?: RequestInit };
let calls: Call[] = [];
type Handler = (url: URL, init?: RequestInit) => { status?: number; body: unknown } | undefined;
function stub(handler: Handler) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    calls.push({ url, init });
    const r = handler(url, init) ?? { status: 404, body: { error: { code: 404 } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}
const eventsCalls = (cal: string) => calls.filter((c) => decodeURIComponent(c.url.pathname) === `/calendar/v3/calendars/${cal}/events`);
const isList = (u: URL) => u.pathname === "/calendar/v3/users/me/calendarList";
const calOf = (u: URL) => /\/calendars\/([^/]+)\/events$/.exec(u.pathname)?.[1];
const evCal = (u: URL) => (calOf(u) ? decodeURIComponent(calOf(u)!) : undefined);

const listPaged: Handler = (u) => {
  if (!isList(u)) return undefined;
  return { body: u.searchParams.get("pageToken") === "clpage2" ? fx("calendarList-page2") : fx("calendarList-page1") };
};
const eventsDefault: Handler = (u) => {
  const cal = evCal(u);
  if (cal === PRIMARY) {
    if (u.searchParams.get("syncToken") === "SYNC-1") return { body: fx("events-primary-delta") };
    return { body: u.searchParams.get("pageToken") === "evpage2" ? fx("events-primary-page2") : fx("events-primary-page1") };
  }
  if (cal === SCHOOL) return { body: fx("events-school") };
  if (cal === GYM) return { body: { items: [] } };
  return undefined;
};
const all: Handler = (u, i) => listPaged(u, i) ?? eventsDefault(u, i);

const rows = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Row[];
const events = () => rows("SELECT * FROM events WHERE user_id=? ORDER BY external_id", U);
const cal = (ext: string) => rows("SELECT * FROM calendars WHERE user_id=? AND linked_account_id=? AND external_id=?", U, A, ext)[0];
const sync = async () => (await import("@/lib/integrations/google/calendar")).syncCalendars(db, U, A, { now: NOW });

beforeAll(async () => {
  process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "gcal-")), "t.db");
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
afterEach(() => vi.unstubAllGlobals());

beforeEach(async () => {
  for (const t of ["events", "calendars", "linked_accounts", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  const { encrypt } = await import("@/lib/crypto");
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@example.com");
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u2", "sub-u2", "u2@example.com");
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(A, U, "google", "sub-g1", PRIMARY, encrypt("tok-access"), encrypt("tok-refresh"), new Date(Date.now() + 3_600_000).toISOString(), JSON.stringify({ plannerCalendarId: PLANNER }));
  // second user with own account, same external calendar ids, must never be touched
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run("acct2", "u2", "google", "sub-g2", "bob@example.com", encrypt("tok-b"), encrypt("r-b"), new Date(Date.now() + 3_600_000).toISOString(), "{}");
  for (const ext of [SCHOOL, GYM]) {
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included,sync_token) VALUES(?,?,?,?,?,1,'U2-TOKEN')").run(`u2cal-${ext}`, "u2", "acct2", ext, "U2 cal");
    db.prepare("INSERT INTO events(id,user_id,source,external_id,title,start,end,calendar_id) VALUES(?,?,?,?,?,?,?,?)")
      .run(`u2ev-${ext}`, "u2", "google", `acct2:${ext}:x1`, "U2 event", "2026-03-20T10:00:00.000Z", "2026-03-20T11:00:00.000Z", `u2cal-${ext}`);
  }
});
const u2State = () => ({
  cals: rows("SELECT external_id,included,sync_token FROM calendars WHERE user_id='u2' ORDER BY external_id"),
  evs: rows("SELECT external_id FROM events WHERE user_id='u2' ORDER BY external_id"),
});

describe("AC-5.1 calendarList import", () => {
  it("AC-5.1 upserts calendars from all pages: new included=1, Planner included=0", async () => {
    stub(all);
    await sync();
    const cals = rows("SELECT external_id,name,included FROM calendars WHERE user_id=? ORDER BY external_id", U);
    expect(cals.map((c) => c.external_id).sort()).toEqual([GYM, PLANNER, PRIMARY, SCHOOL].sort());
    expect(cal(PLANNER).included).toBe(0);
    expect(cal(PRIMARY).included).toBe(1);
    expect(cal(GYM).included).toBe(1);
    expect(cal(SCHOOL).name).toBe("CS Classes");
    expect(calls.some((c) => isList(c.url) && c.url.searchParams.get("pageToken") === "clpage2")).toBe(true);
    expect(eventsCalls(PLANNER)).toHaveLength(0);
  });

  it("AC-5.1 keeps the user's included pick on rerun", async () => {
    stub(all);
    await sync();
    db.prepare("UPDATE calendars SET included=0 WHERE user_id=? AND external_id=?").run(U, SCHOOL);
    db.prepare("UPDATE calendars SET included=1 WHERE user_id=? AND external_id=?").run(U, PLANNER);
    await sync();
    expect(cal(SCHOOL).included).toBe(0);
    expect(cal(PLANNER).included).toBe(1);
  });

  it("AC-5.1 deletes calendars gone from the list together with their events", async () => {
    stub(all);
    await sync();
    expect(events().some((e) => e.external_id.startsWith(`${A}:${SCHOOL}:`))).toBe(true);
    // list without Gym; drop school too
    const u2Before = u2State();
    expect(u2Before.evs).toHaveLength(2);
    stub((u, i) => (isList(u) ? { body: { items: fx("calendarList-after").items.filter((c: { id: string }) => c.id !== SCHOOL) } } : undefined) ?? eventsDefault(u, i));
    await sync();
    expect(cal(SCHOOL)).toBeUndefined();
    expect(cal(GYM)).toBeUndefined();
    expect(events().some((e) => e.external_id.startsWith(`${A}:${SCHOOL}:`))).toBe(false);
    expect(events().some((e) => e.external_id.startsWith(`${A}:${PRIMARY}:`))).toBe(true);
    expect(u2State()).toEqual(u2Before);
  });
});

describe("AC-5.2 event import", () => {
  it("AC-5.2 first sync pages events with singleEvents, window and stores nextSyncToken", async () => {
    stub(all);
    await sync();
    const ec = eventsCalls(PRIMARY);
    expect(ec).toHaveLength(2);
    expect(ec[0].url.searchParams.get("singleEvents")).toBe("true");
    expect(ec[0].url.searchParams.get("timeMin")).toBe("2026-02-08T12:00:00.000Z");
    expect(ec[0].url.searchParams.get("timeMax")).toBe("2027-03-10T12:00:00.000Z");
    expect(ec[0].url.searchParams.get("syncToken")).toBeNull();
    expect(ec[1].url.searchParams.get("pageToken")).toBe("evpage2");
    expect(cal(PRIMARY).sync_token).toBe("SYNC-1");
    expect((ec[0].init?.headers as Record<string, string>)?.authorization ?? new Headers(ec[0].init?.headers).get("authorization")).toBe("Bearer tok-access");
  });

  it("AC-5.2 stores namespaced ids, calendar_id, raw.htmlLink, all-day and timed contracts", async () => {
    stub(all);
    await sync();
    const byId = (id: string) => events().find((e) => e.external_id === `${A}:${PRIMARY}:${id}`)!;
    const e1 = byId("evt1");
    expect(e1).toBeTruthy();
    expect(e1).toMatchObject({ source: "google", kind: "event", title: "Team standup", location: "Room 4", all_day: 0 });
    expect(e1.start).toBe("2026-03-11T13:00:00.000Z");
    expect(e1.end).toBe("2026-03-11T13:30:00.000Z");
    expect(e1.calendar_id).toBe(cal(PRIMARY).id);
    expect(JSON.parse(e1.raw).htmlLink).toBe("https://www.google.com/calendar/event?eid=ZXZ0MQ");
    const e2 = byId("evt2");
    expect(e2).toMatchObject({ all_day: 1, start: "2026-03-16T00:00:00.000Z", end: "2026-03-21T00:00:00.000Z" });
    expect(byId("evt3").start).toBe("2026-03-12T15:00:00.000Z");
    expect(events().every((e) => e.user_id === U && e.source === "google")).toBe(true);
  });

  it("AC-5.2 second run sends syncToken, applies only the delta and removes cancelled", async () => {
    stub(all);
    await sync();
    await sync();
    const last = eventsCalls(PRIMARY).at(-1)!;
    expect(last.url.searchParams.get("syncToken")).toBe("SYNC-1");
    expect(last.url.searchParams.get("timeMin")).toBeNull();
    const ids = events().map((e) => e.external_id);
    expect(ids).not.toContain(`${A}:${PRIMARY}:evt1`);
    expect(ids).toContain(`${A}:${PRIMARY}:evt2`);
    expect(ids).toContain(`${A}:${PRIMARY}:evt4`);
    expect(cal(PRIMARY).sync_token).toBe("SYNC-2");
  });
});

describe("AC-5.3 resync and exclusion", () => {
  it("AC-5.3 410 on incremental sync clears the token and does a full resync in the same call", async () => {
    stub(all);
    await sync();
    db.prepare("UPDATE calendars SET sync_token='STALE' WHERE user_id=? AND external_id=?").run(U, PRIMARY);
    db.prepare("INSERT INTO events(id,user_id,source,external_id,title,start,end) VALUES('stale',?,?,?,?,?,?)")
      .run(U, "google", `${A}:${PRIMARY}:ghost`, "Ghost", "2026-03-20T10:00:00.000Z", "2026-03-20T11:00:00.000Z");
    stub((u, i) => (evCal(u) === PRIMARY && u.searchParams.get("syncToken") === "STALE" ? { status: 410, body: fx("events-gone") } : all(u, i)));
    await sync();
    const ec = eventsCalls(PRIMARY);
    expect(ec[0].url.searchParams.get("syncToken")).toBe("STALE");
    expect(ec[1].url.searchParams.get("syncToken")).toBeNull();
    expect(ec[1].url.searchParams.get("timeMin")).toBe("2026-02-08T12:00:00.000Z");
    expect(cal(PRIMARY).sync_token).toBe("SYNC-1");
    expect(events().map((e) => e.external_id)).not.toContain(`${A}:${PRIMARY}:ghost`);
    expect(events().filter((e) => e.external_id.startsWith(`${A}:${PRIMARY}:`))).toHaveLength(3);
  });

  it("AC-5.3 a 500 on one calendar's incremental sync does not stop the next calendar", async () => {
    stub(all);
    await sync();
    db.prepare("UPDATE calendars SET sync_token='BAD' WHERE user_id=? AND external_id=?").run(U, PRIMARY);
    stub((u, i) => (evCal(u) === PRIMARY && u.searchParams.get("syncToken") === "BAD" ? { status: 500, body: {} } : all(u, i)));
    await expect(sync()).resolves.toBeDefined();
    expect(eventsCalls(SCHOOL).length).toBeGreaterThan(0);
  });

  it("AC-5.3 excluded calendar is not fetched and its events are removed", async () => {
    stub(all);
    await sync();
    expect(events().some((e) => e.external_id.startsWith(`${A}:${SCHOOL}:`))).toBe(true);
    expect(cal(SCHOOL).sync_token).toBeTruthy();
    db.prepare("UPDATE calendars SET included=0 WHERE user_id=? AND external_id=? AND linked_account_id=?").run(U, SCHOOL, A);
    const u2Before = u2State();
    stub(all);
    await sync();
    expect(eventsCalls(SCHOOL)).toHaveLength(0);
    expect(cal(SCHOOL).sync_token).toBeNull();
    expect(u2State()).toEqual(u2Before);
    expect(events().some((e) => e.external_id.startsWith(`${A}:${SCHOOL}:`))).toBe(false);
    expect(events().some((e) => e.external_id.startsWith(`${A}:${PRIMARY}:`))).toBe(true);
  });
});

describe("AC-5.4 idempotence", () => {
  it("AC-5.4 same fixtures twice leave event count and every updated_at unchanged", async () => {
    stub(all);
    await sync();
    const before = events().map((e) => [e.external_id, e.updated_at]);
    expect(before.length).toBe(4);
    const calBefore = rows("SELECT external_id,updated_at FROM calendars WHERE user_id=?", U).map((c) => [c.external_id, c.updated_at]);
    // force a full fetch again (no token) so the same payload is applied twice
    db.prepare("UPDATE calendars SET sync_token=NULL WHERE user_id=?").run(U);
    await new Promise((r) => setTimeout(r, 15));
    await sync();
    expect(events().map((e) => [e.external_id, e.updated_at])).toEqual(before);
    expect(rows("SELECT external_id,updated_at FROM calendars WHERE user_id=?", U).map((c) => [c.external_id, c.updated_at])).toEqual(calBefore);
  });
});
