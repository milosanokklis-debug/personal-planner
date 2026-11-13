process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { place } from "@/lib/planner/place";
import { localDate } from "@/lib/planner/slots";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

// Calendar merge, session edit API: PATCH/DELETE /api/planner/sessions/[id]. Auth, replan and the Planner calendar write are fakes.
type U = { id: string; email: string; name: string | null; picture: string | null };
const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  replan: vi.fn(),
  write: vi.fn(),
  fetch: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  getSession: async () => (h.user ? { id: "s1", userId: h.user.id } : null),
  requireUser: async () => {
    if (!h.user) throw new Error("NEXT_REDIRECT");
    return h.user;
  },
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
vi.mock("@/lib/triage/replan", async (orig) => ({
  ...(await orig<typeof import("@/lib/triage/replan")>()),
  scheduleReplan: (...a: unknown[]) => h.replan(...a),
}));
// Mock both the barrel and the direct module so the route may import the Planner calendar writer either way.
vi.mock("@/lib/integrations", async (orig) => ({
  ...(await orig<typeof import("@/lib/integrations")>()),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));
vi.mock("@/lib/integrations/google/planner-calendar", async (orig) => ({
  ...(await orig<typeof import("@/lib/integrations/google/planner-calendar")>()),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));

const U1: U = { id: "u-u", email: "u@x.test", name: "U", picture: null };
const V1: U = { id: "u-v", email: "v@x.test", name: "V", picture: null };
const ORIGIN = "https://planner.example.com";
const iso = (hrs: number) => new Date(Date.now() + hrs * 3600_000).toISOString();
const db = () => getDb();
const row = (id: string) => db().prepare("SELECT * FROM planned_sessions WHERE id = ?").get(id) as Record<string, unknown> | undefined;

const mk = (id: string, userId: string, o: { source?: string; start?: string; end?: string } = {}) =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,'planned',0,?)`)
    .run(id, userId, "Gym", o.start ?? iso(48), o.end ?? iso(49), o.source ?? "agent");

type Handler = (r: Request, c: unknown) => Promise<Response>;
// The route module does not exist yet. If the import fails, every handler answers 501 so the assertions fail on status and DB state, not on the import.
const routeModule = async (): Promise<Record<string, Handler>> => {
  try {
    return (await import("@/app/api/planner/sessions/[id]/route")) as Record<string, Handler>;
  } catch {
    const unbuilt: Handler = async () => new Response(null, { status: 501 });
    return { PATCH: unbuilt, DELETE: unbuilt };
  }
};

const call = async (m: "PATCH" | "DELETE", id: string, body?: unknown) => {
  const mod = await routeModule();
  const r = new Request(`${ORIGIN}/api/planner/sessions/${id}`, {
    method: m,
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return mod[m](r, { params: Promise.resolve({ id }) });
};

const frame = () => {
  const now = new Date();
  return buildPlanFrame(db(), "u-u", { now, boundaries: parseBoundaries({}), windowEnd: now.getTime() + 7 * 86400000 });
};

beforeEach(() => {
  h.user = U1;
  h.replan.mockReset();
  h.write.mockReset().mockResolvedValue({ status: "ok", created: 0, updated: 1, deleted: 0, errors: [] });
  h.fetch.mockReset();
  vi.stubGlobal("fetch", h.fetch);
  migrate(db());
  for (const t of ["planned_sessions", "events", "calendars", "linked_accounts", "goals", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u-u", "u-v"]) addUser(db(), id);
});

describe("session edit API", () => {
  it("AC-5.1 PATCH {start,end} of own planned block moves it, locks it as source=user and replans", async () => {
    const oldStart = iso(48);
    mk("s1", "u-u", { start: oldStart, end: iso(49) });
    const start = iso(72), end = iso(73);
    const res = await call("PATCH", "s1", { start, end });
    expect(res.status).toBe(200);
    const r = row("s1")!;
    expect(r.start).toBe(start);
    expect(r.end).toBe(end);
    expect(r.locked).toBe(1);
    expect(r.source).toBe("user");
    expect(h.replan).toHaveBeenCalledTimes(1);
    expect((h.replan.mock.calls[0][0] as { id: string }).id).toBe("u-u");
    const tz = parseBoundaries({}).tz;
    const want = [...new Set([oldStart, start].map((t) => localDate(Date.parse(t), tz)))].sort();
    expect([...(h.replan.mock.calls[0][1] as string[])].sort()).toEqual(want);
  });

  it("AC-5.1 an edited block is frozen in the planner inputs, exactly where the user put it", async () => {
    mk("s1", "u-u");
    const start = iso(72), end = iso(73);
    await call("PATCH", "s1", { start, end });
    const f = frame();
    expect(row("s1")!.start).toBe(start);
    expect(f.replaceable.find((s) => s.id === "s1")).toBeUndefined();
    expect(f.input.frozen.some((s) => Date.parse(s.start) === Date.parse(start) && Date.parse(s.end) === Date.parse(end))).toBe(true);
  });

  it("AC-5.2 another user's PATCH and DELETE give 404 and leave the row unchanged", async () => {
    mk("s1", "u-u");
    const before = row("s1");
    h.user = V1;
    expect((await call("PATCH", "s1", { start: iso(72), end: iso(73) })).status).toBe(404);
    expect((await call("DELETE", "s1")).status).toBe(404);
    expect(row("s1")).toEqual(before);
    expect(h.replan).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("AC-5.2 unauthenticated PATCH and DELETE give 401", async () => {
    mk("s1", "u-u");
    const before = row("s1");
    h.user = null;
    expect((await call("PATCH", "s1", { start: iso(72), end: iso(73) })).status).toBe(401);
    expect((await call("DELETE", "s1")).status).toBe(401);
    expect(row("s1")).toEqual(before);
    expect(h.replan).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("AC-5.3 DELETE of a source=user block removes the row", async () => {
    mk("s1", "u-u", { source: "user" });
    const res = await call("DELETE", "s1");
    expect(res.status).toBeLessThan(300);
    expect(row("s1")).toBeUndefined();
    expect(h.replan).toHaveBeenCalled();
    expect(h.write).toHaveBeenCalledTimes(1);
  });

  it("AC-5.3 DELETE of a planner block leaves a skipped, locked tombstone", async () => {
    mk("s1", "u-u", { source: "agent" });
    const res = await call("DELETE", "s1");
    expect(res.status).toBeLessThan(300);
    const r = row("s1")!;
    expect(r).toBeDefined();
    expect(r.status).toBe("skipped");
    expect(r.locked).toBe(1);
    expect(h.write).toHaveBeenCalledTimes(1);
  });

  it("AC-5.3 a tombstone is a busy obstacle in the planner inputs and the block is not recreated", async () => {
    const start = iso(72), end = iso(73);
    mk("s1", "u-u", { source: "agent", start, end });
    await call("DELETE", "s1");
    const f = frame();
    expect(row("s1")?.status).toBe("skipped");
    expect(row("s1")?.start).toBe(start);
    expect(row("s1")?.end).toBe(end);
    expect(h.replan).toHaveBeenCalled();
    expect(f.replaceable.find((s) => s.id === "s1")).toBeUndefined();
    expect(f.input.frozen.some((s) => Date.parse(s.start) === Date.parse(start) && Date.parse(s.end) === Date.parse(end))).toBe(true);
    expect(db().prepare("SELECT COUNT(*) AS n FROM planned_sessions WHERE user_id='u-u' AND status='planned'").get()).toEqual({ n: 0 });
    // A real deterministic placement over this frame puts nothing else on the tombstone slot. place echoes the frozen tombstone itself as a block with ref session:s1, so that one is excluded.
    const [ts, te] = [Date.parse(start), Date.parse(end)];
    const placed = place(f.input).blocks;
    expect(placed.filter((b) => b.ref !== "session:s1" && Date.parse(b.start) < te && Date.parse(b.end) > ts)).toEqual([]);
    expect(db().prepare("SELECT COUNT(*) AS n FROM planned_sessions WHERE user_id='u-u'").get()).toEqual({ n: 1 });
  });

  it("AC-5.4 end <= start gives 400 and changes nothing", async () => {
    mk("s1", "u-u");
    const before = row("s1");
    const t = iso(72);
    expect((await call("PATCH", "s1", { start: t, end: t })).status).toBe(400);
    expect((await call("PATCH", "s1", { start: iso(73), end: iso(72) })).status).toBe(400);
    expect(row("s1")).toEqual(before);
    expect(h.replan).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("AC-5.4 unknown id gives 404 and changes nothing", async () => {
    mk("s1", "u-u");
    const before = row("s1");
    expect((await call("PATCH", "nope", { start: iso(72), end: iso(73) })).status).toBe(404);
    expect((await call("DELETE", "nope")).status).toBe(404);
    expect(row("s1")).toEqual(before);
    expect(h.replan).not.toHaveBeenCalled();
    expect(h.write).not.toHaveBeenCalled();
  });

  it("AC-5.5 PATCH with an imported event id is refused and nothing is written back", async () => {
    addAccount(db(), "u-u");
    const ev = addEvent(db(), "u-u", { key: "imp", title: "Dentist", start: iso(48), end: iso(49) });
    const before = db().prepare("SELECT * FROM events WHERE id = ?").get(ev);
    const res = await call("PATCH", ev, { start: iso(72), end: iso(73) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(db().prepare("SELECT * FROM events WHERE id = ?").get(ev)).toEqual(before);
    expect(h.write).not.toHaveBeenCalled();
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.replan).not.toHaveBeenCalled();
    expect(db().prepare("SELECT COUNT(*) AS n FROM planned_sessions").get()).toEqual({ n: 0 });
  });

  it("AC-5.6 a successful edit writes the Planner calendar and never a source calendar", async () => {
    mk("s1", "u-u");
    const res = await call("PATCH", "s1", { start: iso(72), end: iso(73) });
    expect(res.status).toBe(200);
    expect(h.write).toHaveBeenCalledTimes(1);
    expect(h.write.mock.calls[0][0]).toMatchObject({ id: "u-u" });
    expect(JSON.stringify(h.write.mock.calls[0][1])).toContain("s1");
    expect(h.fetch).not.toHaveBeenCalled();
  });
});
