process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const req = (method: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/schedule-goals`, {
    method,
    headers: { ...(origin ? { origin } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
const prefs = (id = "u1") =>
  JSON.parse((getDb().prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(id) as { prefs: string }).prefs || "{}");

const valid = {
  workingHours: {
    mon: { start: "08:30", end: "16:00" }, tue: { start: "08:30", end: "16:00" }, wed: null, thu: { start: "10:00", end: "18:00" },
    fri: { start: "09:00", end: "12:00" }, sat: null, sun: { start: "13:00", end: "15:00" },
  },
  protected: [{ days: ["mon", "thu"], start: "12:00", end: "13:00", label: "Lunch" }],
  dailyCeilingHours: 3.5,
};

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM users").run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
  db.prepare("INSERT INTO user_settings(id,user_id,prefs) VALUES('s1','u1',?)").run(JSON.stringify({ planner: { assistantModel: "haiku" }, ops: { other: 1 } }));
});

describe("schedule goals", () => {
  it("AC-6.1 with nothing saved, the defaults come back", async () => {
    const { GET } = await import("@/app/api/ops/schedule-goals/route");
    const res = await GET(req("GET", undefined, null));
    expect(res.status).toBe(200);
    const g = await res.json();
    expect(g).toEqual({
      workingHours: {
        mon: { start: "09:00", end: "17:00" }, tue: { start: "09:00", end: "17:00" }, wed: { start: "09:00", end: "17:00" },
        thu: { start: "09:00", end: "17:00" }, fri: { start: "09:00", end: "17:00" }, sat: null, sun: null,
      },
      protected: [],
      dailyCeilingHours: 4,
      // web-full (AC-2.1): the new goals come back with their defaults
      courseHours: [],
      sleep: null,
      latestBlockTime: null,
    });
  });

  it("AC-6.2 a valid PUT saves under prefs.ops.schedule and keeps the other prefs keys", async () => {
    const { GET, PUT } = await import("@/app/api/ops/schedule-goals/route");
    const res = await PUT(req("PUT", valid));
    expect(res.status).toBe(200);
    const p = prefs();
    const filled = { ...valid, courseHours: [], sleep: null, latestBlockTime: null }; // web-full defaults (AC-2.1)
    expect(p.ops.schedule).toEqual(filled);
    expect(p.ops.other).toBe(1);
    expect(p.planner).toEqual({ assistantModel: "haiku" });
    expect(await (await GET(req("GET", undefined, null))).json()).toEqual(filled);
  });

  it.each([
    ["end before start", { ...valid, workingHours: { ...valid.workingHours, mon: { start: "17:00", end: "09:00" } } }],
    ["bad time string", { ...valid, workingHours: { ...valid.workingHours, tue: { start: "9am", end: "17:00" } } }],
    ["hour out of range", { ...valid, protected: [{ days: ["mon"], start: "12:00", end: "25:00" }] }],
    ["unknown weekday in hours", { ...valid, workingHours: { ...valid.workingHours, funday: { start: "09:00", end: "10:00" } } }],
    ["unknown weekday in protected", { ...valid, protected: [{ days: ["moon"], start: "12:00", end: "13:00" }] }],
    ["protected end before start", { ...valid, protected: [{ days: ["mon"], start: "13:00", end: "12:00" }] }],
    ["ceiling too low", { ...valid, dailyCeilingHours: 0.25 }],
    ["ceiling too high", { ...valid, dailyCeilingHours: 17 }],
    ["ceiling not a number", { ...valid, dailyCeilingHours: "4" }],
    ["missing weekday", { ...valid, workingHours: { mon: valid.workingHours.mon } }],
  ])("AC-6.3 %s gets 400 and saves nothing", async (_name, body) => {
    const { PUT } = await import("@/app/api/ops/schedule-goals/route");
    const before = prefs();
    const res = await PUT(req("PUT", body));
    expect(res.status).toBe(400);
    expect(prefs()).toEqual(before);
  });

  it("AC-6.2 a foreign Origin gets 403 and saves nothing; no session gets 401", async () => {
    const { PUT } = await import("@/app/api/ops/schedule-goals/route");
    const before = prefs();
    expect((await PUT(req("PUT", valid, "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await PUT(req("PUT", valid))).status).toBe(401);
    expect(prefs()).toEqual(before);
  });
});
