process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encrypt } from "@/lib/crypto";
import { getDb, migrate } from "@/lib/db";
import { addCanvasAccount, syncCanvas } from "@/lib/integrations/canvas";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => h.user,
}));

const ORIGIN = "https://planner.example.com";
const U = "u1";
const A = "g1";
const NOW = new Date("2026-03-10T12:00:00.000Z");
const day = (n: number) => new Date(NOW.getTime() + n * 86_400_000).toISOString();

type Call = { url: URL; init?: RequestInit };
let calls: Call[] = [];
type Handler = (url: URL, init?: RequestInit) => { status?: number; body: unknown } | undefined;
function stub(handler: Handler) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(raw);
    calls.push({ url, init });
    const r = handler(url, init) ?? { status: 404, body: {} };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  });
}

const db = () => getDb();
const isList = (u: URL) => u.pathname === "/calendar/v3/users/me/calendarList";
const isEvents = (u: URL) => /\/calendars\/[^/]+\/events$/.test(u.pathname);
const isToken = (u: URL) => u.hostname === "oauth2.googleapis.com" && u.pathname === "/token";
const listBody = { items: [{ id: "primary", summary: "Main" }] };
const gEvent = { id: "ev1", summary: "Lecture", start: { dateTime: "2026-03-12T10:00:00Z" }, end: { dateTime: "2026-03-12T11:00:00Z" } };

beforeEach(() => {
  h.user = { id: U, email: "u1@x.test", name: "U1", picture: null };
  const d = db();
  migrate(d);
  for (const t of ["events", "calendars", "linked_accounts", "users"]) d.prepare(`DELETE FROM ${t}`).run();
  d.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  d.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)",
  ).run(A, U, "google", "sub-g1", "a@gmail.com", encrypt("tok-access"), encrypt("tok-refresh"), new Date(Date.now() + 3_600_000).toISOString(), "{}");
});
afterEach(() => vi.unstubAllGlobals());

const syncGoogle = async () => (await import("@/lib/integrations/google/calendar")).syncCalendars(db(), U, A, { now: NOW });

describe("calendar untick resets sync token", () => {
  it("untick sets sync_token NULL; retick then does a full fetch and events return", async () => {
    db().prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name,included,sync_token) VALUES(?,?,?,?,?,1,?)")
      .run("cal1", U, A, "primary", "Main", "TOK1");
    const { PATCH } = await import("@/app/api/integrations/calendars/[id]/route");
    const patch = (included: boolean) =>
      PATCH(
        new Request(`${ORIGIN}/api/integrations/calendars/cal1`, {
          method: "PATCH",
          headers: { origin: ORIGIN, "content-type": "application/json" },
          body: JSON.stringify({ included }),
        }),
        { params: Promise.resolve({ id: "cal1" }) },
      );

    expect((await patch(false)).status).toBe(200);
    expect(db().prepare("SELECT sync_token FROM calendars WHERE id='cal1'").get()).toEqual({ sync_token: null });

    expect((await patch(true)).status).toBe(200);
    stub((u) => {
      if (isList(u)) return { body: listBody };
      if (isEvents(u)) {
        if (u.searchParams.has("syncToken")) return { body: { items: [], nextSyncToken: "TOK2" } };
        return { body: { items: [gEvent], nextSyncToken: "TOK2" } };
      }
      return undefined;
    });
    await syncGoogle();
    const ev = calls.filter((c) => isEvents(c.url));
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((c) => !c.url.searchParams.has("syncToken"))).toBe(true);
    const rows = db().prepare("SELECT external_id FROM events WHERE user_id=?").all(U);
    expect(rows).toEqual([{ external_id: `${A}:primary:ev1` }]);
  });
});

describe("Canvas REST past-due assignments", () => {
  const BASE = "https://lms.example.edu";
  const pub = async () => [{ address: "93.184.216.34", family: 4 }];
  it("keeps an assignment due 5 days ago, drops one due 40 days ago (window now-30d)", async () => {
    const all = [
      { id: 501, name: "Recent", due_at: day(-5), html_url: `${BASE}/courses/9/assignments/501` },
      { id: 502, name: "Old", due_at: day(-40), html_url: `${BASE}/courses/9/assignments/502` },
    ];
    stub((u) => {
      if (u.pathname === "/api/v1/courses") return { body: [{ id: 9 }] };
      if (u.pathname === "/api/v1/courses/9/assignments") {
        // Canvas semantics: bucket=future returns only upcoming work
        return { body: u.searchParams.get("bucket") === "future" ? all.filter((a) => a.due_at > NOW.toISOString()) : all };
      }
      if (u.pathname === "/api/v1/planner/items") return { body: [] };
      if (u.pathname === "/api/v1/calendar_events") return { body: [] };
      return undefined;
    });
    const { id } = await addCanvasAccount(db(), U, { baseUrl: BASE, token: "tok-canvas", lookup: pub });
    const res = await syncCanvas(db(), U, id, { now: NOW, lookup: pub });
    expect(res.status).toBe("ok");
    const ids = (db().prepare("SELECT external_id e FROM events WHERE user_id=? ORDER BY external_id").all(U) as { e: string }[]).map((r) => r.e);
    expect(ids).toEqual([`${id}:assignment:501`]);
  });
});

describe("Google 401 on events.list", () => {
  const run = (second: "ok" | "401") => {
    let n = 0;
    stub((u) => {
      if (isToken(u)) return { body: { access_token: "tok-fresh", expires_in: 3600 } };
      if (isList(u)) return { body: listBody };
      if (isEvents(u)) {
        n++;
        if (n === 1 || second === "401") return { status: 401, body: { error: { code: 401 } } };
        return { body: { items: [gEvent], nextSyncToken: "T" } };
      }
      return undefined;
    });
  };
  const evCalls = () => calls.filter((c) => isEvents(c.url));
  const refreshes = () => calls.filter((c) => isToken(c.url));
  const auth = (c: Call) => new Headers(c.init?.headers).get("authorization");

  it("one forced token refresh then a retry that succeeds", async () => {
    run("ok");
    await syncGoogle();
    expect(refreshes().length).toBe(1);
    expect(evCalls().length).toBe(2);
    expect(auth(evCalls()[1])).toBe("Bearer tok-fresh");
    expect(db().prepare("SELECT count(*) c FROM events WHERE user_id=?").get(U)).toEqual({ c: 1 });
  });

  it("a second 401 fails without looping: 2 events.list calls, 1 forced refresh", async () => {
    run("401");
    await syncGoogle().catch(() => {});
    expect(evCalls().length).toBe(2);
    expect(refreshes().length).toBe(1);
  });
});
