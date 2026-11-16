process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addUser } from "../fixtures/judgment/week";

// Calendar merge finish: POST schedules a replan; DELETE of a user block purges only after a successful Planner write. Google is faked.
const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  replan: vi.fn(),
  write: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/triage/replan", async (orig) => ({
  ...(await orig<typeof import("@/lib/triage/replan")>()),
  scheduleReplan: (...a: unknown[]) => h.replan(...a),
}));
vi.mock("@/lib/integrations", async (orig) => ({
  ...(await orig<typeof import("@/lib/integrations")>()),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));
vi.mock("@/lib/integrations/google/planner-calendar", async (orig) => ({
  ...(await orig<typeof import("@/lib/integrations/google/planner-calendar")>()),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));

const ORIGIN = "https://planner.example.com";
const iso = (hrs: number) => new Date(Date.now() + hrs * 3600_000).toISOString();
const db = () => getDb();
const row = (id: string) => db().prepare("SELECT * FROM planned_sessions WHERE id = ?").get(id) as Record<string, unknown> | undefined;
const mkUser = (id: string) =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,'planned',1,'user')`)
    .run(id, "u-u", "Gym", iso(48), iso(49));

type Handler = (r: Request, c?: unknown) => Promise<Response>;
const del = async (id: string) => {
  const mod = (await import("@/app/api/planner/sessions/[id]/route")) as Record<string, Handler>;
  const r = new Request(`${ORIGIN}/api/planner/sessions/${id}`, { method: "DELETE", headers: { origin: ORIGIN } });
  return mod.DELETE(r, { params: Promise.resolve({ id }) });
};
const post = async (body: unknown) => {
  const mod = (await import("@/app/api/planner/sessions/route")) as Record<string, Handler>;
  const r = new Request(`${ORIGIN}/api/planner/sessions`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return mod.POST(r);
};

beforeEach(() => {
  // Pin Date only (not timers/promises) so iso() and the route's local-day maths are stable at any wall clock or TZ.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-15T12:00:00Z"));
  h.user = { id: "u-u", email: "u@x.test", name: "U", picture: null };
  h.replan.mockReset();
  h.write.mockReset().mockResolvedValue({ status: "ok", created: 0, updated: 0, deleted: 1, errors: [] });
  migrate(db());
  for (const t of ["planned_sessions", "events", "calendars", "linked_accounts", "goals", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  addUser(db(), "u-u");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("finish: edit API round 2", () => {
  it("POST of a user block schedules a replan for that user and the block's day", async () => {
    const res = await post({ title: "Dentist", start: iso(48), end: iso(49) });
    expect(res.status).toBe(201);
    expect(h.replan).toHaveBeenCalledTimes(1);
    const [user, days] = h.replan.mock.calls[0] as [{ id: string }, string[]];
    expect(user.id).toBe("u-u");
    expect(days).toEqual([iso(48).slice(0, 10)]);
  });

  it("DELETE of a user block with a rejected calendar write keeps the row as a skipped tombstone and returns ok", async () => {
    mkUser("b1");
    h.write.mockRejectedValue(new Error("google down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await del("b1");
    log.mockRestore();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
    expect(row("b1")?.status).toBe("skipped");
  });

  it("DELETE of a user block with a write that returns status error keeps the skipped tombstone and returns ok", async () => {
    mkUser("b1");
    h.write.mockResolvedValue({ status: "error", created: 0, updated: 0, deleted: 0, errors: ["boom"] });
    const res = await del("b1");
    expect(res.status).toBe(200);
    expect(row("b1")?.status).toBe("skipped");
  });

  it("DELETE of a user block with a successful write removes the row", async () => {
    mkUser("b1");
    const res = await del("b1");
    expect(res.status).toBe(200);
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(row("b1")).toBeUndefined();
  });
});
