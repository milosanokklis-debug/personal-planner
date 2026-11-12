process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { formatWhen, recordSessionDecision, userTimezone } from "@/lib/memory";
import { readCappedBody } from "@/lib/planner/body";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const req = (path: string, method: string, body: unknown, raw?: string) =>
  new Request(`${ORIGIN}/api${path}`, {
    method,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: raw ?? JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const iso = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const db = () => getDb();
const mems = () => db().prepare("SELECT content FROM memories WHERE user_id='ua'").all() as { content: string }[];
const mk = (id: string, status = "planned", locked = 0, start = "2030-03-02T14:00:00.000Z") =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,?,'agent')`)
    .run(id, "ua", "Gym", start, "2030-03-02T15:00:00.000Z", status, locked);

beforeEach(() => {
  h.user = { id: "ua", email: "ua@x.test", name: "A", picture: null };
  migrate(db());
  for (const t of ["memories", "planned_sessions", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  db().prepare("INSERT INTO users(id,google_sub,email) VALUES('ua','s','ua@x.test')").run();
});

describe("memory follow-ups", () => {
  it("uses the user's timezone in the decision sentence", () => {
    db().prepare("INSERT INTO user_settings(id,user_id,prefs,timezone) VALUES('x','ua','{}','Asia/Tokyo')").run();
    mk("s1");
    recordSessionDecision(db(), "ua", "s1", "accept");
    expect(mems()[0].content).toContain("Asia/Tokyo");
    expect(mems()[0].content).toContain("11:00 PM");
  });

  it("falls back to America/New_York for unset or invalid timezones", () => {
    expect(userTimezone(db(), "ua")).toBe("America/New_York");
    db().prepare("INSERT INTO user_settings(id,user_id,prefs,timezone) VALUES('x','ua','{}','Nope/Zone')").run();
    expect(userTimezone(db(), "ua")).toBe("America/New_York");
  });

  it("does not throw on a malformed stored start", () => {
    expect(formatWhen("garbage", "America/New_York")).toBe("garbage");
    mk("s1", "planned", 0, "not-a-date");
    expect(recordSessionDecision(db(), "ua", "s1", "reject")).toEqual({ ok: true });
    expect(mems()).toHaveLength(1);
  });

  it("repeat accept adds no second memory", () => {
    mk("s1");
    recordSessionDecision(db(), "ua", "s1", "accept");
    expect(recordSessionDecision(db(), "ua", "s1", "accept")).toEqual({ ok: true });
    expect(mems()).toHaveLength(1);
  });

  it("repeat reject and move on settled sessions are invalid-state or no-ops without memories", () => {
    mk("s1");
    recordSessionDecision(db(), "ua", "s1", "reject");
    expect(recordSessionDecision(db(), "ua", "s1", "reject")).toEqual({ ok: false, error: "invalid-state" });
    mk("s2");
    const t = { start: "2030-03-03T15:00:00.000Z", end: "2030-03-03T16:00:00.000Z" };
    recordSessionDecision(db(), "ua", "s2", "move", t);
    expect(recordSessionDecision(db(), "ua", "s2", "move", t)).toEqual({ ok: true });
    expect(mems()).toHaveLength(2);
  });

  it("refuses sessions in other states (done, skipped) with invalid-state", () => {
    for (const st of ["done", "skipped"]) {
      mk(`d-${st}`, st);
      expect(recordSessionDecision(db(), "ua", `d-${st}`, "accept")).toEqual({ ok: false, error: "invalid-state" });
    }
    expect(mems()).toHaveLength(0);
  });
});

describe("route follow-ups", () => {
  it("POST sessions rejects past starts with 400 and uses user tz in memory", async () => {
    const { POST } = await import("@/app/api/planner/sessions/route");
    expect((await POST(req("/planner/sessions", "POST", { title: "t", start: iso(-3), end: iso(-2) }))).status).toBe(400);
    db().prepare("INSERT INTO user_settings(id,user_id,prefs,timezone) VALUES('x','ua','{}','Asia/Tokyo')").run();
    expect((await POST(req("/planner/sessions", "POST", { title: "t", start: iso(2), end: iso(3) }))).status).toBe(201);
    expect(mems()[0].content).toContain("Asia/Tokyo");
  });

  it("move to a past time is 400 and leaves the session alone", async () => {
    mk("s1");
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    const res = await POST(req("/planner/sessions/s1", "POST", { action: "move", start: iso(-3), end: iso(-2) }), ctx("s1"));
    expect(res.status).toBe(400);
    expect(mems()).toHaveLength(0);
  });

  it("boundaries: too many days is 400, days and entries are deduped, tz comes from settings", async () => {
    const { PUT } = await import("@/app/api/planner/boundaries/route");
    const base = { sleepStart: "23:00", sleepEnd: "07:00", bufferMin: 10 };
    const w = (days: number[]) => ({ days, start: "09:00", end: "17:00" });
    expect((await PUT(req("/planner/boundaries", "PUT", { ...base, noWork: [w([0, 1, 2, 3, 4, 5, 6, 0])] }))).status).toBe(400);
    db().prepare("INSERT INTO user_settings(id,user_id,prefs,timezone) VALUES('x','ua','{}','Asia/Tokyo')").run();
    const res = await PUT(req("/planner/boundaries", "PUT", { ...base, noWork: [w([3, 1, 1]), w([1, 3])] }));
    expect(res.status).toBe(200);
    const { boundaries } = await res.json();
    expect(boundaries.noWork).toEqual([w([1, 3])]);
    expect(boundaries.tz).toBe("Asia/Tokyo");
  });

  it("oversized bodies get 413 on planner and assistant routes", async () => {
    const big = JSON.stringify({ message: "x".repeat(20_000), title: "t" });
    const s = await import("@/app/api/planner/sessions/route");
    expect((await s.POST(req("/planner/sessions", "POST", null, big))).status).toBe(413);
    const m = await import("@/app/api/planner/memories/route");
    expect((await m.POST(req("/planner/memories", "POST", null, big))).status).toBe(413);
    const a = await import("@/app/api/assistant/model/route");
    expect((await a.PUT(req("/assistant/model", "PUT", null, big))).status).toBe(413);
  });
});

describe("readCappedBody", () => {
  const r = (body: string, headers: Record<string, string> = {}) => new Request("http://x/", { method: "POST", body, headers });
  it("parses objects, returns {} for malformed or non-objects, 413 when over 16 KB", async () => {
    expect(await readCappedBody(r('{"a":1}'))).toEqual({ a: 1 });
    expect(await readCappedBody(r("nope"))).toEqual({});
    expect(await readCappedBody(r("[1]"))).toEqual({});
    const over = await readCappedBody(r("x".repeat(16 * 1024 + 1)));
    expect((over as Response).status).toBe(413);
    const declared = await readCappedBody(r("{}", { "content-length": "99999" }));
    expect((declared as Response).status).toBe(413);
  });
});
