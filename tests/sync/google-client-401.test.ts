process.env.DATABASE_PATH = ":memory:";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/crypto";
import { getDb, migrate } from "@/lib/db";

const U = "u1";
const A = "g1";
const NOW = new Date("2026-03-10T12:00:00.000Z");
const GMAIL_FX = join(__dirname, "fixtures/google/gmail");
const gfx = (n: string) => readFileSync(join(GMAIL_FX, n), "utf8");

type Call = { url: URL; init?: RequestInit; method: string };
let calls: Call[] = [];
type Reply = { status?: number; body: unknown } | undefined;
function stub(handler: (c: Call, nth: number) => Reply) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const c: Call = { url: new URL(raw), init, method: (init?.method ?? "GET").toUpperCase() };
    calls.push(c);
    const nth = calls.filter((x) => x.method === c.method && x.url.pathname === c.url.pathname).length;
    const r = handler(c, nth) ?? { status: 404, body: {} };
    const s = r.status ?? 200;
    const body = typeof r.body === "string" ? r.body : JSON.stringify(r.body);
    return new Response(s === 204 ? null : body, { status: s, headers: { "content-type": "application/json" } });
  });
}
const isToken = (u: URL) => u.hostname === "oauth2.googleapis.com" && u.pathname === "/token";
const refreshes = () => calls.filter((c) => isToken(c.url));
const auth = (c: Call) => new Headers(c.init?.headers).get("authorization");
const TOKEN = { body: { access_token: "tok-fresh", expires_in: 3600 } };
const E401 = { status: 401, body: { error: { code: 401 } } };

const db = () => getDb();
beforeEach(() => {
  const d = db();
  migrate(d);
  for (const t of ["planned_sessions", "email_items", "events", "calendars", "linked_accounts", "users"]) d.prepare(`DELETE FROM ${t}`).run();
  d.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  d.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(A, U, "google", "sub-g1", "a@gmail.com", encrypt("tok-access"), encrypt("tok-refresh"), new Date(Date.now() + 3_600_000).toISOString(), "{}");
});
afterEach(() => vi.unstubAllGlobals());

describe("syncCalendars 401 refresh-once", () => {
  const isList = (u: URL) => u.pathname === "/calendar/v3/users/me/calendarList";
  const isEvents = (u: URL) => /\/calendars\/[^/]+\/events$/.test(u.pathname);
  const gEvent = { id: "ev1", summary: "L", start: { dateTime: "2026-03-12T10:00:00Z" }, end: { dateTime: "2026-03-12T11:00:00Z" } };
  const run = (second: "ok" | "401") =>
    stub((c) => {
      if (isToken(c.url)) return TOKEN;
      if (isList(c.url)) return { body: { items: [{ id: "primary", summary: "Main" }] } };
      if (isEvents(c.url)) {
        const n = calls.filter((x) => isEvents(x.url)).length;
        if (n === 1 || second === "401") return E401;
        return { body: { items: [gEvent], nextSyncToken: "T" } };
      }
      return undefined;
    });
  const sync = async () => (await import("@/lib/integrations/google/calendar")).syncCalendars(db(), U, A, { now: NOW });

  it("syncCalendars: first 401 forces one refresh and one successful retry", async () => {
    run("ok");
    await sync();
    const ev = calls.filter((c) => isEvents(c.url));
    expect(refreshes().length).toBe(1);
    expect(ev.length).toBe(2);
    expect(auth(ev[1])).toBe("Bearer tok-fresh");
  });

  it("syncCalendars: second 401 fails with no third request", async () => {
    run("401");
    await sync().catch(() => {});
    expect(calls.filter((c) => isEvents(c.url)).length).toBe(2);
    expect(refreshes().length).toBe(1);
  });
});

describe("syncGmail 401 refresh-once", () => {
  const isM1 = (u: URL) => /\/messages\/m1$/.test(u.pathname);
  const run = (second: "ok" | "401") =>
    stub((c) => {
      const p = c.url.pathname;
      if (isToken(c.url)) return TOKEN;
      if (p.endsWith("/profile")) return { body: gfx("profile.json") };
      if (p.endsWith("/messages")) return { body: c.url.searchParams.get("pageToken") ? gfx("list-page2.json") : gfx("list-page1.json") };
      const m = p.match(/\/messages\/([^/]+)$/);
      if (m) {
        if (m[1] === "m1") {
          const n = calls.filter((x) => isM1(x.url)).length;
          if (n === 1 || second === "401") return E401;
        }
        return { body: gfx(`message-${m[1]}.json`) };
      }
      return undefined;
    });
  const sync = async () => (await import("@/lib/integrations/google/gmail")).syncGmail(db(), U, A, { now: NOW });

  it("syncGmail: first 401 on a message GET forces one refresh and one successful retry", async () => {
    run("ok");
    await sync().catch(() => {});
    const m1 = calls.filter((c) => isM1(c.url));
    expect(refreshes().length).toBe(1);
    expect(m1.length).toBe(2);
    expect(auth(m1[1])).toBe("Bearer tok-fresh");
    expect(db().prepare("SELECT count(*) c FROM email_items").get()).toEqual({ c: 3 });
  });

  it("syncGmail: second 401 fails with no third request", async () => {
    run("401");
    await expect(sync()).rejects.toBeTruthy();
    expect(refreshes().length).toBe(1);
    expect(calls.filter((c) => isM1(c.url)).length).toBe(2);
  });
});

describe("writePlannedSessions 401 refresh-once", () => {
  const isInsert = (c: Call) => c.method === "POST" && /\/events$/.test(decodeURIComponent(c.url.pathname));
  const run = (second: "ok" | "401") =>
    stub((c) => {
      const path = decodeURIComponent(c.url.pathname);
      if (isToken(c.url)) return TOKEN;
      if (c.method === "GET" && path === "/calendar/v3/users/me/calendarList") return { body: { items: [{ id: "cal-p", summary: "Planner" }] } };
      if (c.method === "GET" && /\/events$/.test(path)) return { body: { items: [] } };
      if (isInsert(c)) {
        const n = calls.filter(isInsert).length;
        if (n === 1 || second === "401") return E401;
        return { body: { id: "gev-1" } };
      }
      return undefined;
    });
  const write = async () => {
    db().prepare("INSERT INTO planned_sessions(id,user_id,title,start,end,status) VALUES(?,?,?,?,?,?)")
      .run("s1", U, "Study", "2026-03-12T09:00:00.000Z", "2026-03-12T10:00:00.000Z", "planned");
    return (await import("@/lib/integrations/google/planner-calendar")).writePlannedSessions(
      { id: U },
      [{ id: "s1", title: "Study", start: "2026-03-12T09:00:00.000Z", end: "2026-03-12T10:00:00.000Z" }],
      { db: db() },
    );
  };

  it("writePlannedSessions: first 401 on insert forces one refresh and one successful retry", async () => {
    run("ok");
    const r = await write();
    const ins = calls.filter(isInsert);
    expect(refreshes().length).toBe(1);
    expect(ins.length).toBe(2);
    expect(auth(ins[1])).toBe("Bearer tok-fresh");
    expect(r.status).toBe("ok");
    expect(r.created).toBe(1);
  });

  it("writePlannedSessions: second 401 returns status error with errors filled and no third insert", async () => {
    run("401");
    const r = await write();
    expect(r.status).toBe("error");
    expect(r.errors.length).toBeGreaterThan(0);
    expect(refreshes().length).toBe(1);
    expect(calls.filter(isInsert).length).toBe(2);
  });
});
