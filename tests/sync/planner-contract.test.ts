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
const write = async (sessions: { id: string; title: string; start: string; end: string }[]) => {
  const integrations = await import("@/lib/integrations");
  const fn = Reflect.get(integrations, "writePlannedSessions") as (
    user: { id: string; email: string },
    rows: { id: string; title: string; start: string; end: string }[],
    ctx: { runId: string; trigger: string; now: Date; db: Db },
  ) => Promise<{ status: string; created: number; updated: number; deleted: number; errors: string[] }>;
  expect(typeof fn).toBe("function");
  const rows = sessions.map(({ id, title, start, end }) => ({ id, title, start, end }));
  return fn({ id: U, email: "u1@example.com" }, rows, { runId: "run1", trigger: "manual", now: new Date(), db });
};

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

describe("AC-contract writePlannedSessions as called by the planner", () => {
  it("AC-contract creates events and returns empty errors", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub();
    const r = await write([addSession("s1", 9), addSession("s2", 11)]);
    expect(r).toMatchObject({ status: "ok", created: 2, updated: 0, deleted: 0, errors: [] });
    expect(session("s1").external_event_id).toBe("gev-new-1");
  });

  it("AC-contract patches a changed session with an existing external id from the DB", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub();
    const s = addSession("s1", 9, "planned", "gev-1");
    plannerEvents = [{ id: "gev-1", summary: "Old", start: { dateTime: T(8) }, end: { dateTime: T(9) }, extendedProperties: { private: { plannerSessionId: "s1" } } }];
    const r = await write([s]);
    expect(r).toMatchObject({ status: "ok", created: 0, updated: 1, deleted: 0, errors: [] });
    expect(by("PATCH", /\/events\/gev-1$/)).toHaveLength(1);
  });

  it("AC-contract deletes orphan events in the span", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    const s = addSession("s1", 9, "planned", "gev-1");
    plannerEvents = [
      { id: "gev-1", summary: "Study s1", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "s1" } } },
      { id: "gev-orphan", summary: "Gone", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "nope" } } },
    ];
    stub();
    const r = await write([s]);
    expect(by("DELETE", /\/events\/gev-orphan$/)).toHaveLength(1);
    expect(r).toMatchObject({ status: "ok", deleted: 1, errors: [] });
  });

  it("AC-contract returns non-empty errors on API failure without throwing", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    stub((c) => (c.method === "POST" && /\/events$/.test(c.url.pathname) ? { status: 403, body: { error: { code: 403, message: "forbidden" } } } : undefined));
    const r = await write([addSession("s1", 9)]);
    expect(r.status).toBe("error");
    expect(Array.isArray(r.errors) && r.errors.length > 0).toBe(true);
  });

  it("AC-contract deletes the Google event of a session marked skipped in the DB", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    addSession("s1", 9, "skipped", "gev-1");
    const s2 = addSession("s2", 9);
    plannerEvents = [{ id: "gev-1", summary: "Study s1", start: { dateTime: T(9) }, end: { dateTime: T(10) }, extendedProperties: { private: { plannerSessionId: "s1" } } }];
    stub();
    const r = await write([s2]);
    expect(by("DELETE", /\/events\/gev-1$/)).toHaveLength(1);
    expect(session("s1").external_event_id).toBeNull();
    expect(r.deleted).toBe(1);
  });

  it("AC-contract deletes events of skipped sessions when no rows are passed", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    addSession("s1", 9, "skipped", "gev-1");
    addSession("s2", 11, "skipped", "gev-2");
    stub();
    const r = await write([]);
    expect(by("DELETE", /\/events\/gev-1$/)).toHaveLength(1);
    expect(by("DELETE", /\/events\/gev-2$/)).toHaveLength(1);
    expect(session("s1").external_event_id).toBeNull();
    expect(session("s2").external_event_id).toBeNull();
    expect(r.deleted).toBe(2);
  });

  it("AC-contract deletes a skipped session's event outside the span of the passed rows", async () => {
    await seedAccount(A, "2026-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: OLD_CAL }));
    addSession("s1", 20, "skipped", "gev-far");
    const s2 = addSession("s2", 9);
    stub();
    const r = await write([s2]);
    expect(by("DELETE", /\/events\/gev-far$/)).toHaveLength(1);
    expect(session("s1").external_event_id).toBeNull();
    expect(r.deleted).toBe(1);
  });
});
