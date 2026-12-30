process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null }, hub: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/ops/hub", () => ({ withHub: h.hub }));

const ORIGIN = "https://planner.example.com";
const put = async (body: unknown, origin = ORIGIN) => {
  const { PUT } = await import("@/app/api/ops/display-zone/route");
  return PUT(new Request(`${ORIGIN}/api/ops/display-zone`, { method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }));
};
const read = async (id = "u1") => (await import("@/lib/ops/display-zone")).readDisplayZone(getDb(), id);
const row = (id = "u1") => getDb().prepare("SELECT prefs, timezone FROM user_settings WHERE user_id=?").get(id) as { prefs: string; timezone: string };
const as = (id: string) => (h.user = { id, email: `${id}@x.test`, name: null, picture: null });

beforeEach(() => {
  as("u1");
  h.hub.mockReset();
  const db = getDb();
  migrate(db);
  db.prepare("DELETE FROM users").run();
  for (const id of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES('s1','u1','Europe/Paris',?)").run(JSON.stringify({ planner: { assistantModel: "haiku" }, ops: { other: 1 } }));
});

describe("display time zone", () => {
  it("AC-1.1 is New York until the user picks one, with or without a settings row", async () => {
    expect(await read("u1")).toBe("America/New_York");
    expect(await read("u2")).toBe("America/New_York");
  });

  it("AC-1.2 saves and reads back, and keeps every other key, the planner's zone and the hub untouched", async () => {
    const res = await put({ timeZone: "Asia/Tokyo" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ timeZone: "Asia/Tokyo" });
    expect(await read()).toBe("Asia/Tokyo");
    expect(JSON.parse(row().prefs)).toEqual({ planner: { assistantModel: "haiku" }, ops: { other: 1, displayTimezone: "Asia/Tokyo" } });
    expect(row().timezone).toBe("Europe/Paris");
    expect(h.hub).not.toHaveBeenCalled();
  });

  it("AC-1.3 keeps two users apart, also for a user without a settings row", async () => {
    as("u2");
    expect((await put({ timeZone: "UTC" })).status).toBe(200);
    expect([await read("u1"), await read("u2")]).toEqual(["America/New_York", "UTC"]);
  });

  it.each(["Mars/Olympus", "EST5", "", "america/new_york", 5, null, undefined, ["UTC"]])("AC-1.4 refuses %j and names the field", async (timeZone) => {
    const res = await put({ timeZone });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid", field: "timeZone" });
    expect(await read()).toBe("America/New_York");
  });

  it("AC-1.5 needs a session and the site's own origin", async () => {
    expect((await put({ timeZone: "UTC" }, "https://evil.example")).status).toBe(403);
    h.user = null;
    expect((await put({ timeZone: "UTC" })).status).toBe(401);
    expect(await read()).toBe("America/New_York");
  });

  it.each(["{not json", "[1]", JSON.stringify({ ops: "text" })])("AC-1.6 does not write over corrupt prefs: %s", async (prefs) => {
    getDb().prepare("UPDATE user_settings SET prefs=? WHERE user_id='u1'").run(prefs);
    const res = await put({ timeZone: "UTC" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "prefs-corrupt" });
    expect(row().prefs).toBe(prefs);
    expect(await read()).toBe("America/New_York");
  });

  it("AC-1.7 a stored zone this server does not know reads as the default", async () => {
    getDb().prepare("UPDATE user_settings SET prefs=? WHERE user_id='u1'").run(JSON.stringify({ ops: { displayTimezone: "Mars/Olympus" } }));
    expect(await read()).toBe("America/New_York");
  });
});
