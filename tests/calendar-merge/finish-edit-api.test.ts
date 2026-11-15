process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addUser } from "../fixtures/judgment/week";

// Calendar merge finish: F5 session edit API guards. Auth, replan and the Planner calendar write are fakes (no Google call).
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
const mk = (id: string, o: { source?: string; status?: string } = {}) =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,0,?)`)
    .run(id, "u-u", "Gym", iso(48), iso(49), o.status ?? "planned", o.source ?? "agent");

type Handler = (r: Request, c: unknown) => Promise<Response>;
const call = async (m: "PATCH" | "DELETE", id: string, body?: unknown) => {
  const mod = (await import("@/app/api/planner/sessions/[id]/route")) as Record<string, Handler>;
  const r = new Request(`${ORIGIN}/api/planner/sessions/${id}`, {
    method: m,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return mod[m](r, { params: Promise.resolve({ id }) });
};

beforeEach(() => {
  h.user = { id: "u-u", email: "u@x.test", name: "U", picture: null };
  h.replan.mockReset();
  h.write.mockReset().mockResolvedValue({ status: "ok", created: 0, updated: 1, deleted: 0, errors: [] });
  migrate(db());
  for (const t of ["planned_sessions", "events", "calendars", "linked_accounts", "goals", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  addUser(db(), "u-u");
});

describe("finish: F5 session edit guards", () => {
  it("F5 PATCH of a done row gives 409 and changes nothing", async () => {
    mk("s1", { status: "done" });
    const before = row("s1");
    const res = await call("PATCH", "s1", { start: iso(72), end: iso(73) });
    expect(res.status).toBe(409);
    expect(row("s1")).toEqual(before);
    expect(h.replan).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("F5 PATCH with a start in the past gives 400 past-times and changes nothing", async () => {
    mk("s1");
    const before = row("s1");
    const res = await call("PATCH", "s1", { start: iso(-3), end: iso(-2) });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("past-times");
    expect(row("s1")).toEqual(before);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("F5 DELETE of a done row gives 409 and leaves it untouched", async () => {
    mk("s1", { status: "done" });
    const before = row("s1");
    expect((await call("DELETE", "s1")).status).toBe(409);
    expect(row("s1")).toEqual(before);
    expect(h.write).not.toHaveBeenCalled();
  });

  it("F5 PATCH title: valid title is saved trimmed; empty or over 120 chars gives 400", async () => {
    mk("s1");
    expect((await call("PATCH", "s1", { start: iso(72), end: iso(73), title: "  Run  " })).status).toBe(200);
    expect(row("s1")!.title).toBe("Run");
    for (const title of ["   ", "x".repeat(121), 5]) {
      expect((await call("PATCH", "s1", { start: iso(80), end: iso(81), title })).status).toBe(400);
    }
    expect(row("s1")!.title).toBe("Run");
  });

  it("F5 a failing calendar write is logged, the edit stays saved and the response is 200", async () => {
    mk("s1");
    h.write.mockRejectedValue(new Error("google down"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const start = iso(72);
    const res = await call("PATCH", "s1", { start, end: iso(73) });
    expect(res.status).toBe(200);
    expect(row("s1")!.start).toBe(start);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("F5 deleting a user block: at the moment of the Planner write the row is still there, skipped; afterwards it is gone", async () => {
    mk("s1", { source: "user" });
    let seen: Record<string, unknown> | undefined;
    h.write.mockImplementation(async () => {
      seen = row("s1");
      return { status: "ok", created: 0, updated: 0, deleted: 1, errors: [] };
    });
    expect((await call("DELETE", "s1")).status).toBeLessThan(300);
    expect(seen?.status).toBe("skipped");
    expect(row("s1")).toBeUndefined();
  });
});
