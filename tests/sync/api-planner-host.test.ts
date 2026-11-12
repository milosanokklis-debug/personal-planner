process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
}));

const ORIGIN = "https://planner.example.com";
const BASE = `${ORIGIN}/api/integrations`;
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const req = (path: string, method = "GET", body?: unknown) =>
  new Request(`${BASE}${path}`, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const none = undefined as never;
const FUTURE = new Date(Date.now() + 3_600_000).toISOString();

function google(id: string, createdAt: string, status = "active", meta = "{}") {
  getDb()
    .prepare(
      "INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
    )
    .run(id, "u1", "google", id, `${id}@gmail.com`, encrypt(`tok-${id}`), encrypt("r"), FUTURE, meta, status, createdAt);
}
const prefsRow = () => getDb().prepare("SELECT prefs FROM user_settings WHERE user_id='u1'").get() as { prefs: string } | undefined;
const setPrefs = (o: unknown) => getDb().prepare("INSERT OR REPLACE INTO user_settings(user_id,prefs) VALUES('u1',?)").run(JSON.stringify(o));
const hostFlags = async () => {
  const { GET } = await import("@/app/api/integrations/accounts/route");
  const body = await (await GET(req("/accounts"))).json();
  return Object.fromEntries(body.accounts.filter((a: { provider?: string }) => a.provider !== "ics").map((a: { id: string; plannerHost: boolean }) => [a.id, a.plannerHost]));
};
const resolve = async () => {
  const mod = (await import("@/lib/integrations/google/planner-calendar")) as unknown as {
    plannerHostAccountId?: (db: unknown, userId: string) => string | null;
  };
  expect(typeof mod.plannerHostAccountId).toBe("function");
  return mod.plannerHostAccountId!(getDb(), "u1");
};

beforeEach(() => {
  h.user = me;
  const db = getDb();
  migrate(db);
  for (const t of ["planned_sessions", "events", "academic_periods", "calendars", "linked_accounts", "user_settings", "users"])
    db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u1", "sub-u1", "u1@x.test");
});
afterEach(() => vi.unstubAllGlobals());

describe("planner host preference contract", () => {
  it("PATCH writes nested sync.plannerAccountId and keeps other prefs", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    setPrefs({ theme: "dark", sync: { other: 1 } });
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    expect((await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"))).status).toBe(200);
    const p = JSON.parse(prefsRow()!.prefs);
    expect(p).toEqual({ theme: "dark", sync: { other: 1, plannerAccountId: "g2" } });
    expect(p["sync.plannerAccountId"]).toBeUndefined();
  });

  it("PATCH creates prefs when no settings row exists", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    await PATCH(req("/accounts/g1", "PATCH", { plannerHost: true }), ctx("g1"));
    expect(JSON.parse(prefsRow()!.prefs).sync.plannerAccountId).toBe("g1");
  });

  it("AC-9.3 PATCH on stored prefs array `[]` saves nested sync.plannerAccountId", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    getDb().prepare("INSERT OR REPLACE INTO user_settings(user_id,prefs) VALUES('u1',?)").run("[]");
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    expect((await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"))).status).toBe(200);
    expect(JSON.parse(prefsRow()!.prefs).sync.plannerAccountId).toBe("g2");
  });

  it("AC-9.3 PATCH replaces non-object sync value with nested sync.plannerAccountId", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    setPrefs({ sync: "x" });
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    expect((await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"))).status).toBe(200);
    expect(JSON.parse(prefsRow()!.prefs).sync.plannerAccountId).toBe("g2");
  });

  it("AC-9.3 PATCH on invalid JSON prefs saves nested sync.plannerAccountId", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    getDb().prepare("INSERT OR REPLACE INTO user_settings(user_id,prefs) VALUES('u1',?)").run("{");
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    expect((await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"))).status).toBe(200);
    expect(JSON.parse(prefsRow()!.prefs).sync.plannerAccountId).toBe("g2");
  });

  it("AC-9.3 host falls back to first active google when stored id points to a missing account", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    setPrefs({ sync: { plannerAccountId: "deleted-gone" } });
    expect(await resolve()).toBe("g1");
    expect(await hostFlags()).toMatchObject({ g1: true, g2: false });
  });

  it("GET plannerHost flag matches plannerHostAccountId", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z");
    setPrefs({ sync: { plannerAccountId: "g2" } });
    const id = await resolve();
    expect(id).toBe("g2");
    expect(await hostFlags()).toMatchObject({ g1: false, g2: true });
  });

  it("falls back to first active google when stored host is reauth", async () => {
    google("g1", "2026-01-01T00:00:00Z");
    google("g2", "2026-02-01T00:00:00Z", "reauth");
    setPrefs({ sync: { plannerAccountId: "g2" } });
    expect(await resolve()).toBe("g1");
    expect(await hostFlags()).toMatchObject({ g1: true, g2: false });
  });

  it("default host skips a non-active first google account", async () => {
    google("g1", "2026-01-01T00:00:00Z", "reauth");
    google("g2", "2026-02-01T00:00:00Z");
    expect(await resolve()).toBe("g2");
    expect(await hostFlags()).toMatchObject({ g1: false, g2: true });
  });

  it("returns null with no usable google account", async () => {
    google("g1", "2026-01-01T00:00:00Z", "reauth");
    expect(await resolve()).toBeNull();
  });

  it("writePlannedSessions uses the PATCHed host", async () => {
    google("g1", "2026-01-01T00:00:00Z", "active", JSON.stringify({ plannerCalendarId: "cal-g1" }));
    google("g2", "2026-02-01T00:00:00Z", "active", JSON.stringify({ plannerCalendarId: "cal-g2" }));
    const { PATCH } = await import("@/app/api/integrations/accounts/[id]/route");
    await PATCH(req("/accounts/g2", "PATCH", { plannerHost: true }), ctx("g2"));
    const calls: { method: string; path: string; auth: string | null }[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const u = new URL(raw);
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, path: decodeURIComponent(u.pathname), auth: new Headers(init?.headers).get("authorization") });
      if (method === "GET" && u.pathname.endsWith("/calendarList")) return Response.json({ items: [{ id: "cal-g2" }, { id: "cal-g1" }] });
      if (method === "GET") return Response.json({ items: [] });
      return Response.json({ id: "gev1" });
    });
    getDb().prepare("INSERT INTO planned_sessions(id,user_id,title,start,end,status) VALUES(?,?,?,?,?,?)")
      .run("s1", "u1", "Study", "2026-03-12T09:00:00.000Z", "2026-03-12T10:00:00.000Z", "planned");
    const { writePlannedSessions } = await import("@/lib/integrations/google/planner-calendar");
    const r = await writePlannedSessions(getDb(), { id: "u1" }, [
      { id: "s1", title: "Study", start: "2026-03-12T09:00:00.000Z", end: "2026-03-12T10:00:00.000Z", status: "planned", external_event_id: null },
    ]);
    expect(r.status).toBe("ok");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.auth === "Bearer tok-g2")).toBe(true);
    const ins = calls.find((c) => c.method === "POST" && c.path.endsWith("/events"));
    expect(ins?.path).toBe("/calendar/v3/calendars/cal-g2/events");
  });

  it("DELETE removes a manual academic period and its academic events row", async () => {
    const { addManualPeriod } = await import("@/lib/integrations/academic");
    const { id } = await addManualPeriod(getDb(), "u1", { kind: "break", title: "Spring break", start: "2026-03-14", end: "2026-03-22" });
    const db = getDb();
    const pid = (db.prepare("SELECT id FROM academic_periods WHERE user_id='u1' AND external_id=?").get(id) as { id: string }).id;
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE user_id='u1' AND source='academic'").get()).toEqual({ n: 1 });
    const { DELETE } = await import("@/app/api/integrations/academic/route");
    expect((await DELETE(req(`/academic?id=${pid}`, "DELETE"), none)).status).toBe(200);
    expect(db.prepare("SELECT 1 FROM academic_periods WHERE id=?").get(pid)).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) n FROM events WHERE user_id='u1' AND source='academic'").get()).toEqual({ n: 0 });
  });
});
