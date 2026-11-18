process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { addUser } from "../fixtures/judgment/week";

// Which planned_sessions rows reach the Google Planner calendar. Google is a fetch stub; the planner run and the PATCH route are real.
const h = vi.hoisted(() => ({ user: { id: "u1", email: "u1@example.com", name: "U", picture: null } }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => h.user, getCurrentUser: async () => h.user }));
vi.mock("@/lib/triage/replan", async (orig) => ({ ...(await orig<typeof import("@/lib/triage/replan")>()), scheduleReplan: () => {} }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: async () => ({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } }),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: async () => ({ ok: true, data: { warnings: [], questions: [] } }) }));
vi.mock("@/lib/integrations", async () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) =>
    import("@/lib/integrations/google/planner-calendar").then((m) => (m.writePlannedSessions as (...x: unknown[]) => unknown)(...a)),
}));

const U = "u1";
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday
const CAL = "c_planner@group.calendar.google.com";
const db = () => getDb();

type Call = { method: string; path: string; body: { extendedProperties?: { private?: { plannerSessionId?: string } } } | undefined };
let calls: Call[] = [];
let nextEv = 0;
const stub = () => {
  calls = [];
  nextEv = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const path = decodeURIComponent(url.pathname);
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const ok = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (method === "POST" && /\/events$/.test(path)) return ok({ id: `gev-${++nextEv}` });
    if (method === "PATCH") return ok({ id: path.split("/").pop() });
    if (method === "DELETE") return ok(null, 204);
    if (method === "GET" && /\/events$/.test(path)) return ok({ items: [] });
    return ok({});
  });
};
const created = () => calls.filter((c) => c.method === "POST" && /\/events$/.test(c.path)).map((c) => c.body?.extendedProperties?.private?.plannerSessionId);
const pushed = () => calls.filter((c) => ["POST", "PATCH", "DELETE"].includes(c.method) && /\/events/.test(c.path));
const iso = (d: string, h: number) => `2026-02-${d}T${String(h).padStart(2, "0")}:00:00.000Z`;
const mk = (id: string, o: { source: string; category: string | null; start: string; end: string; locked?: number; ext?: string }) =>
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category,external_event_id) VALUES(?,?,?,?,?,'planned',?,?,?,?)`)
    .run(id, U, `T ${id}`, o.start, o.end, o.locked ?? 0, o.source, o.category, o.ext ?? null);
const plan = () => runPlanner({ id: U, email: "u1@example.com" }, { runId: "r1", trigger: "manual", now: NOW, db: db() });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  migrate(db());
  for (const t of ["planned_sessions", "todos", "events", "calendars", "linked_accounts", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  addUser(db(), U);
  db().prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run("us1", U, "America/New_York", "{}");
  storeDefaultRoutines(db(), U);
  const { encrypt } = await import("@/lib/crypto");
  db()
    .prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("acct1", U, "google", "sub-acct1", "a@example.com", encrypt("tok"), encrypt("r"), "2099-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: CAL }));
  stub();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("planner push rule", () => {
  it("AC-1.1 a plan run pushes an assistant row (source user, category fixed) and one (source user, category free)", async () => {
    mk("a-fixed", { source: "user", category: "fixed", start: iso("03", 15), end: iso("03", 16), locked: 1 });
    mk("a-free", { source: "user", category: "free", start: iso("03", 17), end: iso("03", 18), locked: 1 });
    await plan();
    expect(created()).toEqual(expect.arrayContaining(["a-fixed", "a-free"]));
  });

  it("AC-1.2 a plan run does not push deterministic routine/free rows", async () => {
    // Precondition only: routines are planned once the wizard is done (gaps are no longer filled with free rows).
    db().prepare("INSERT OR REPLACE INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(U);
    mk("a-null", { source: "user", category: null, start: iso("03", 15), end: iso("03", 16), locked: 1 }); // eligible today and after row so the Google call happens
    await plan();
    const det = (db().prepare("SELECT id FROM planned_sessions WHERE source != 'user' AND category IN ('routine','free')").all() as { id: string }[]).map((r) => r.id);
    expect(det.length).toBeGreaterThan(0);
    const made = created();
    expect(made.length).toBeGreaterThan(0); // not vacuous: the run did write to Google
    for (const id of det) expect(made).not.toContain(id);
  });

  it("AC-1.3 PATCH on a routine row pushes it, and a following plan run keeps it (no delete, no second create)", async () => {
    mk("r1", { source: "deterministic", category: "routine", start: iso("04", 15), end: iso("04", 16) });
    const { PATCH } = await import("@/app/api/planner/sessions/[id]/route");
    const o = "https://planner.example.com";
    const res = await PATCH(
      new Request(`${o}/api/planner/sessions/r1`, { method: "PATCH", headers: { origin: o, "content-type": "application/json" }, body: JSON.stringify({ start: iso("04", 18), end: iso("04", 19) }) }),
      { params: Promise.resolve({ id: "r1" }) },
    );
    expect(res.status).toBe(200);
    expect(db().prepare("SELECT source FROM planned_sessions WHERE id='r1'").get()).toMatchObject({ source: "user" });
    expect(created()).toEqual(["r1"]);
    expect(db().prepare("SELECT external_event_id FROM planned_sessions WHERE id='r1'").get()).toMatchObject({ external_event_id: "gev-1" });
    db().prepare("UPDATE planned_sessions SET title='Moved' WHERE id='r1'").run(); // a later change the next run must carry to Google
    calls.length = 0;
    await plan();
    expect(calls.filter((c) => c.method === "DELETE")).toEqual([]);
    expect(created()).not.toContain("r1");
    expect(pushed().filter((c) => c.method === "PATCH" && c.path.endsWith("/gev-1"))).toHaveLength(1);
  });
});
