process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

type U = { id: string; email: string; name: string | null; picture: string | null };
const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const A: U = { id: "ua", email: "ua@x.test", name: "A", picture: null };
const ORIGIN = "https://planner.example.com";
const BASE = `${ORIGIN}/api/planner`;
const req = (path: string, method = "GET", body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${BASE}${path}`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

const iso = (offsetH: number) => new Date(Date.now() + offsetH * 3600_000).toISOString();
const db = () => getDb();
const row = (sql: string, ...a: unknown[]) => db().prepare(sql).get(...a) as Record<string, unknown> | undefined;
const count = (sql: string, ...a: unknown[]) => (row(sql, ...a) as { n: number }).n;

const mkSession = (id: string, userId: string, extra: { start?: string; end?: string } = {}) =>
  db()
    .prepare(
      `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,'planned',0,'agent')`,
    )
    .run(id, userId, "Gym", extra.start ?? iso(48), extra.end ?? iso(49));
const mkMemory = (id: string, userId: string, content = "likes mornings") =>
  db().prepare("INSERT INTO memories(id,user_id,kind,content) VALUES(?,?,'preference',?)").run(id, userId, content);

beforeEach(() => {
  h.user = A;
  migrate(db());
  for (const t of ["memories", "planned_sessions", "goals", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  for (const id of ["ua", "ub"])
    db().prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
});

type Call = (origin?: string | null) => Promise<Response>;
const routes = async () => {
  const s = await import("@/app/api/planner/sessions/route");
  const sid = await import("@/app/api/planner/sessions/[id]/route");
  const m = await import("@/app/api/planner/memories/route");
  const mid = await import("@/app/api/planner/memories/[id]/route");
  const b = await import("@/app/api/planner/boundaries/route");
  return {
    reads: [
      ["GET sessions", () => s.GET(req("/sessions"))],
      ["GET memories", () => m.GET(req("/memories"))],
      ["GET boundaries", () => b.GET(req("/boundaries"))],
    ] as [string, Call][],
    writes: [
      ["POST sessions", (o) => s.POST(req("/sessions", "POST", { title: "t", start: iso(2), end: iso(3) }, o))],
      ["POST sessions/id", (o) => sid.POST(req("/sessions/x", "POST", { action: "accept" }, o), ctx("x"))],
      ["POST memories", (o) => m.POST(req("/memories", "POST", { kind: "preference", content: "c" }, o))],
      ["PATCH memories/id", (o) => mid.PATCH(req("/memories/x", "PATCH", { content: "c" }, o), ctx("x"))],
      ["DELETE memories/id", (o) => mid.DELETE(req("/memories/x", "DELETE", undefined, o), ctx("x"))],
      ["PUT boundaries", (o) => b.PUT(req("/boundaries", "PUT", { sleepStart: "22:00" }, o))],
    ] as [string, Call][],
  };
};

describe("planner API auth (AC-5.1)", () => {
  it("AC-5.1 no session or pre-2FA session -> every route returns 401", async () => {
    h.user = null; // getCurrentUser is null for pre-2FA sessions too
    const { reads, writes } = await routes();
    for (const [name, call] of [...reads, ...writes]) {
      const res = await call(ORIGIN);
      expect(res.status, name).toBe(401);
    }
  });
  it.each(["https://evil.example.com", "http://planner.example.com", null])(
    "AC-5.1 bad Origin %s on every write route -> 403 {error:forbidden}",
    async (origin) => {
      const { writes } = await routes();
      for (const [name, call] of writes) {
        const res = await call(origin);
        expect(res.status, name).toBe(403);
        expect(await res.json(), name).toEqual({ error: "forbidden" });
      }
    },
  );
  it("AC-5.1 bad Origin is rejected before the session check", async () => {
    h.user = null;
    const { writes } = await routes();
    const res = await writes[0][1]("https://evil.example.com");
    expect(res.status).toBe(403);
  });
});

describe("planner API tenancy (AC-5.2)", () => {
  it("AC-5.2 acting on another user's session returns 404 and changes nothing", async () => {
    mkSession("sb", "ub");
    const before = row("SELECT * FROM planned_sessions WHERE id='sb'");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    for (const body of [{ action: "accept" }, { action: "reject" }, { action: "move", start: iso(5), end: iso(6) }]) {
      const res = await POST(req("/sessions/sb", "POST", body), ctx("sb"));
      expect(res.status).toBe(404);
    }
    expect(row("SELECT * FROM planned_sessions WHERE id='sb'")).toEqual(before);
    expect(count("SELECT COUNT(*) n FROM memories")).toBe(0);
  });
  it("AC-5.2 unknown session id returns 404", async () => {
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    expect((await POST(req("/sessions/nope", "POST", { action: "accept" }), ctx("nope"))).status).toBe(404);
  });
  it("AC-5.2 PATCH and DELETE of another user's memory return 404 and change nothing", async () => {
    mkMemory("mb", "ub", "secret");
    const before = row("SELECT * FROM memories WHERE id='mb'");
    const { PATCH, DELETE } = await import("@/app/api/planner/memories/[id]/route");
    expect((await PATCH(req("/memories/mb", "PATCH", { content: "x", pinned: true }), ctx("mb"))).status).toBe(404);
    expect((await DELETE(req("/memories/mb", "DELETE"), ctx("mb"))).status).toBe(404);
    expect(row("SELECT * FROM memories WHERE id='mb'")).toEqual(before);
  });
  it("AC-5.2 lists only the caller's sessions and memories", async () => {
    mkSession("sa", "ua");
    mkSession("sb", "ub");
    mkMemory("ma", "ua", "mine-text");
    mkMemory("mb", "ub", "theirs-text");
    const s = await import("@/app/api/planner/sessions/route");
    const m = await import("@/app/api/planner/memories/route");
    const st = JSON.stringify(await (await s.GET(req("/sessions"))).json());
    expect(st).toContain("sa");
    expect(st).not.toContain("sb");
    const mt = JSON.stringify(await (await m.GET(req("/memories"))).json());
    expect(mt).toContain("mine-text");
    expect(mt).not.toContain("theirs-text");
  });
  it("AC-5.2 creating a session with another user's goal returns 404 or 400 and inserts nothing", async () => {
    db().prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('gb','ub','gym','Gym')").run();
    const { POST } = await import("@/app/api/planner/sessions/route");
    const res = await POST(req("/sessions", "POST", { title: "t", start: iso(2), end: iso(3), goal_id: "gb" }));
    expect([400, 404]).toContain(res.status);
    expect(count("SELECT COUNT(*) n FROM planned_sessions")).toBe(0);
  });
});

describe("planner API behavior (AC-5.3)", () => {
  it("AC-5.3 GET sessions returns upcoming sessions within 14 days only", async () => {
    mkSession("soon", "ua", { start: iso(24), end: iso(25) });
    mkSession("far", "ua", { start: iso(24 * 20), end: iso(24 * 20 + 1) });
    const { GET } = await import("@/app/api/planner/sessions/route");
    const t = JSON.stringify(await (await GET(req("/sessions"))).json());
    expect(t).toContain("soon");
    expect(t).not.toContain("far");
  });
  it("AC-5.3 POST sessions creates a locked user session with ISO-Z times", async () => {
    db().prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('ga','ua','gym','Gym')").run();
    const { POST } = await import("@/app/api/planner/sessions/route");
    const start = "2030-05-06T14:00:00.000Z";
    const end = "2030-05-06T15:00:00.000Z";
    const res = await POST(req("/sessions", "POST", { title: "Study", start, end, goal_id: "ga" }));
    expect(res.status).toBeLessThan(300);
    const r = row("SELECT * FROM planned_sessions WHERE user_id='ua'")!;
    expect(r).toMatchObject({ title: "Study", source: "user", locked: 1, goal_id: "ga", start, end });
  });
  it.each([
    ["end before start", { title: "t", start: "2030-05-06T15:00:00.000Z", end: "2030-05-06T14:00:00.000Z" }],
    ["end equals start", { title: "t", start: "2030-05-06T15:00:00.000Z", end: "2030-05-06T15:00:00.000Z" }],
    ["longer than 24h", { title: "t", start: "2030-05-06T00:00:00.000Z", end: "2030-05-07T00:00:01.000Z" }],
    ["not a date", { title: "t", start: "tomorrow", end: "later" }],
    ["no Z offset", { title: "t", start: "2030-05-06T14:00:00+02:00", end: "2030-05-06T15:00:00+02:00" }],
    ["title over 120", { title: "x".repeat(121), start: "2030-05-06T14:00:00.000Z", end: "2030-05-06T15:00:00.000Z" }],
    ["empty title", { title: "", start: "2030-05-06T14:00:00.000Z", end: "2030-05-06T15:00:00.000Z" }],
  ])("AC-5.3 POST sessions rejects %s with 400", async (_n, body) => {
    const { POST } = await import("@/app/api/planner/sessions/route");
    expect((await POST(req("/sessions", "POST", body))).status).toBe(400);
    expect(count("SELECT COUNT(*) n FROM planned_sessions")).toBe(0);
  });

  it("AC-5.3 accept locks the session and records a decision memory", async () => {
    mkSession("s1", "ua");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    expect((await POST(req("/sessions/s1", "POST", { action: "accept" }), ctx("s1"))).status).toBeLessThan(300);
    expect(row("SELECT locked FROM planned_sessions WHERE id='s1'")).toMatchObject({ locked: 1 });
    expect(count("SELECT COUNT(*) n FROM memories WHERE user_id='ua' AND kind='decision' AND source='user' AND status='active'")).toBe(1);
  });
  it("AC-5.3 reject marks the session skipped and records a decision memory", async () => {
    mkSession("s1", "ua");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    expect((await POST(req("/sessions/s1", "POST", { action: "reject" }), ctx("s1"))).status).toBeLessThan(300);
    expect(row("SELECT status FROM planned_sessions WHERE id='s1'")).toMatchObject({ status: "skipped" });
    expect(count("SELECT COUNT(*) n FROM memories WHERE user_id='ua' AND kind='decision'")).toBe(1);
  });
  it("AC-5.3 move sets new times, locks, and records a decision memory", async () => {
    mkSession("s1", "ua");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    const start = "2030-05-06T14:00:00.000Z";
    const end = "2030-05-06T15:00:00.000Z";
    expect((await POST(req("/sessions/s1", "POST", { action: "move", start, end }), ctx("s1"))).status).toBeLessThan(300);
    expect(row('SELECT "start","end",locked FROM planned_sessions WHERE id=\'s1\'')).toMatchObject({ start, end, locked: 1 });
    expect(count("SELECT COUNT(*) n FROM memories WHERE user_id='ua' AND kind='decision'")).toBe(1);
  });
  it.each([
    ["unknown action", { action: "explode" }],
    ["missing action", {}],
    ["move without times", { action: "move" }],
    ["move end before start", { action: "move", start: "2030-05-06T15:00:00.000Z", end: "2030-05-06T14:00:00.000Z" }],
    ["move bad time", { action: "move", start: "soon", end: "later" }],
  ])("AC-5.3 session action %s returns 400 and changes nothing", async (_n, body) => {
    mkSession("s1", "ua");
    const before = row("SELECT * FROM planned_sessions WHERE id='s1'");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    expect((await POST(req("/sessions/s1", "POST", body), ctx("s1"))).status).toBe(400);
    expect(row("SELECT * FROM planned_sessions WHERE id='s1'")).toEqual(before);
    expect(count("SELECT COUNT(*) n FROM memories")).toBe(0);
  });

  it("AC-5.3 POST memories creates an active user memory; GET lists it", async () => {
    const m = await import("@/app/api/planner/memories/route");
    const res = await m.POST(req("/memories", "POST", { kind: "boundary", content: "No calls before 9" }));
    expect(res.status).toBeLessThan(300);
    expect(row("SELECT * FROM memories WHERE user_id='ua'")).toMatchObject({
      kind: "boundary", content: "No calls before 9", source: "user", status: "active",
    });
    expect(JSON.stringify(await (await m.GET(req("/memories"))).json())).toContain("No calls before 9");
  });
  it.each([
    ["over 500 chars", { kind: "preference", content: "x".repeat(501) }],
    ["empty", { kind: "preference", content: "" }],
    ["bad kind", { kind: "mood", content: "ok" }],
  ])("AC-5.3 POST memories rejects %s with 400", async (_n, body) => {
    const m = await import("@/app/api/planner/memories/route");
    expect((await m.POST(req("/memories", "POST", body))).status).toBe(400);
    expect(count("SELECT COUNT(*) n FROM memories")).toBe(0);
  });
  it("AC-5.3 PATCH memory edits content, kind and pin", async () => {
    mkMemory("m1", "ua");
    const { PATCH } = await import("@/app/api/planner/memories/[id]/route");
    const res = await PATCH(req("/memories/m1", "PATCH", { content: "new text", kind: "boundary", pinned: true }), ctx("m1"));
    expect(res.status).toBeLessThan(300);
    expect(row("SELECT * FROM memories WHERE id='m1'")).toMatchObject({ content: "new text", kind: "boundary", pinned: 1 });
  });
  it("AC-5.3 PATCH memory status accepts or rejects a proposal", async () => {
    db().prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES('p1','ua','preference','p','agent','proposed')").run();
    db().prepare("INSERT INTO memories(id,user_id,kind,content,source,status) VALUES('p2','ua','preference','q','agent','proposed')").run();
    const { PATCH } = await import("@/app/api/planner/memories/[id]/route");
    expect((await PATCH(req("/memories/p1", "PATCH", { status: "active" }), ctx("p1"))).status).toBeLessThan(300);
    expect((await PATCH(req("/memories/p2", "PATCH", { status: "rejected" }), ctx("p2"))).status).toBeLessThan(300);
    expect(row("SELECT status FROM memories WHERE id='p1'")).toMatchObject({ status: "active" });
    expect(row("SELECT status FROM memories WHERE id='p2'")).toMatchObject({ status: "rejected" });
  });
  it("AC-5.3 PATCH memory with status active on a non-proposed memory returns 409 not-proposed and changes nothing", async () => {
    mkMemory("m1", "ua", "keep me");
    const { PATCH } = await import("@/app/api/planner/memories/[id]/route");
    const res = await PATCH(req("/memories/m1", "PATCH", { content: "changed", pinned: true, status: "active" }), ctx("m1"));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not-proposed" });
    expect(row("SELECT content, pinned FROM memories WHERE id='m1'")).toMatchObject({ content: "keep me", pinned: 0 });
  });
  it("AC-5.3 POST sessions also records one active user decision memory", async () => {
    const { POST } = await import("@/app/api/planner/sessions/route");
    expect((await POST(req("/sessions", "POST", { title: "Study", start: iso(2), end: iso(3) }))).status).toBe(201);
    expect(count("SELECT COUNT(*) n FROM memories WHERE user_id='ua' AND kind='decision' AND source='user' AND status='active'")).toBe(1);
  });
  it("AC-5.3 PATCH memory with content over 500 returns 400 and keeps the old text", async () => {
    mkMemory("m1", "ua", "keep me");
    const { PATCH } = await import("@/app/api/planner/memories/[id]/route");
    expect((await PATCH(req("/memories/m1", "PATCH", { content: "x".repeat(501) }), ctx("m1"))).status).toBe(400);
    expect(row("SELECT content FROM memories WHERE id='m1'")).toMatchObject({ content: "keep me" });
  });
  it("AC-5.3 DELETE memory removes it", async () => {
    mkMemory("m1", "ua");
    const { DELETE } = await import("@/app/api/planner/memories/[id]/route");
    expect((await DELETE(req("/memories/m1", "DELETE"), ctx("m1"))).status).toBeLessThan(300);
    expect(count("SELECT COUNT(*) n FROM memories")).toBe(0);
  });

  it("AC-5.3 GET boundaries returns defaults when unset", async () => {
    const { GET } = await import("@/app/api/planner/boundaries/route");
    const res = await GET(req("/boundaries"));
    expect(res.status).toBe(200);
    const t = JSON.stringify(await res.json());
    expect(t).toContain("23:00");
    expect(t).toContain("07:00");
  });
  it("AC-5.3 PUT boundaries persists under prefs.planner.boundaries and keeps other prefs", async () => {
    db().prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES('us','ua',?)").run(
      JSON.stringify({ theme: "dark", planner: { assistantModel: "sonnet" } }),
    );
    const body = { sleepStart: "22:30", sleepEnd: "06:30", noWork: [{ days: [0, 6], start: "09:00", end: "17:00" }], bufferMin: 15 };
    const { PUT, GET } = await import("@/app/api/planner/boundaries/route");
    expect((await PUT(req("/boundaries", "PUT", body))).status).toBeLessThan(300);
    const prefs = JSON.parse((row("SELECT prefs FROM user_settings WHERE user_id='ua'") as { prefs: string }).prefs);
    expect(prefs.theme).toBe("dark");
    expect(prefs.planner.assistantModel).toBe("sonnet");
    expect(prefs.planner.boundaries).toMatchObject(body);
    expect(JSON.stringify(await (await GET(req("/boundaries"))).json())).toContain("22:30");
  });
  it.each([
    ["bad HH:MM", { sleepStart: "25:00", sleepEnd: "07:00", noWork: [], bufferMin: 10 }],
    ["bad HH:MM format", { sleepStart: "9pm", sleepEnd: "07:00", noWork: [], bufferMin: 10 }],
    ["day 7", { sleepStart: "23:00", sleepEnd: "07:00", noWork: [{ days: [7], start: "09:00", end: "10:00" }], bufferMin: 10 }],
    ["day -1", { sleepStart: "23:00", sleepEnd: "07:00", noWork: [{ days: [-1], start: "09:00", end: "10:00" }], bufferMin: 10 }],
    ["bufferMin 121", { sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: 121 }],
    ["bufferMin -1", { sleepStart: "23:00", sleepEnd: "07:00", noWork: [], bufferMin: -1 }],
  ])("AC-5.3 PUT boundaries rejects %s with 400 and stores nothing", async (_n, body) => {
    const { PUT } = await import("@/app/api/planner/boundaries/route");
    expect((await PUT(req("/boundaries", "PUT", body))).status).toBe(400);
    const r = row("SELECT prefs FROM user_settings WHERE user_id='ua'") as { prefs: string } | undefined;
    expect(r ? JSON.parse(r.prefs).planner?.boundaries : undefined).toBeUndefined();
  });
});
