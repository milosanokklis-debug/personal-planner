process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addUser } from "../fixtures/judgment/week";

// Orphan sweep must cover a moved session's OLD time span. Google is a fetch stub; the PATCH route and writePlannedSessions are real.
const h = vi.hoisted(() => ({ user: { id: "u1", email: "u1@example.com", name: "U", picture: null } }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => h.user, getCurrentUser: async () => h.user }));
vi.mock("@/lib/triage/replan", async (orig) => ({ ...(await orig<typeof import("@/lib/triage/replan")>()), scheduleReplan: () => {} }));
vi.mock("@/lib/integrations", async () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) =>
    import("@/lib/integrations/google/planner-calendar").then((m) => (m.writePlannedSessions as (...x: unknown[]) => unknown)(...a)),
}));

const U = "u1";
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday
const CAL = "c_planner@group.calendar.google.com";
const db = () => getDb();
const iso = (d: string, h: number) => `2026-02-${d}T${String(h).padStart(2, "0")}:00:00.000Z`;

type Ev = { id: string; summary: string; start: { dateTime: string }; end: { dateTime: string }; extendedProperties?: { private: { plannerSessionId: string } } };
const ev = (id: string, d: string, sid?: string): Ev => ({
  id,
  summary: id,
  start: { dateTime: iso(d, 15) },
  end: { dateTime: iso(d, 16) },
  ...(sid ? { extendedProperties: { private: { plannerSessionId: sid } } } : {}),
});
type Call = { method: string; path: string; url: URL };
let calls: Call[] = [];
let plannerEvents: Ev[] = [];
let nextEv = 0;
const stub = () => {
  calls = [];
  nextEv = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const path = decodeURIComponent(url.pathname);
    calls.push({ method, path, url });
    const ok = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (method === "POST" && /\/events$/.test(path)) return ok({ id: `gev-new-${++nextEv}` });
    if (method === "PATCH") return ok({ id: path.split("/").pop() });
    if (method === "DELETE") return ok(null, 204);
    if (method === "GET" && /\/events$/.test(path)) {
      const min = Date.parse(url.searchParams.get("timeMin") ?? "");
      const max = Date.parse(url.searchParams.get("timeMax") ?? "");
      return ok({ items: plannerEvents.filter((e) => Date.parse(e.start.dateTime) < max && Date.parse(e.end.dateTime) > min) });
    }
    return ok({});
  });
};
const lists = () => calls.filter((c) => c.method === "GET" && /\/events$/.test(c.path));
const dels = () => calls.filter((c) => c.method === "DELETE").map((c) => c.path.split("/").pop());

// A user-source session moved Tue 15:00 -> Thu 15:00 through the real PATCH route.
async function moveTueToThu() {
  db()
    .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category,external_event_id) VALUES('mv',?,'Moved','${iso("03", 15)}','${iso("03", 16)}','planned',1,'user','fixed','gev-mv')`)
    .run(U);
  const { PATCH } = await import("@/app/api/planner/sessions/[id]/route");
  const o = "https://planner.example.com";
  const res = await PATCH(
    new Request(`${o}/api/planner/sessions/mv`, { method: "PATCH", headers: { origin: o, "content-type": "application/json" }, body: JSON.stringify({ start: iso("05", 15), end: iso("05", 16) }) }),
    { params: Promise.resolve({ id: "mv" }) },
  );
  expect(res.status).toBe(200);
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  migrate(db());
  for (const t of ["planned_sessions", "todos", "events", "calendars", "linked_accounts", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  addUser(db(), U);
  const { encrypt } = await import("@/lib/crypto");
  db()
    .prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("acct1", U, "google", "sub-acct1", "a@example.com", encrypt("tok"), encrypt("r"), "2099-01-01T00:00:00.000Z", JSON.stringify({ plannerCalendarId: CAL }));
  plannerEvents = [];
  stub();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("planner sweep of a moved session's old position", () => {
  it("AC-2.1 a Tue->Thu move deletes the orphan event left on Tuesday", async () => {
    plannerEvents = [ev("gev-gone1", "03", "gone1"), ev("gev-mv", "03", "mv")];
    await moveTueToThu();
    expect(dels()).toContain("gev-gone1");
  });

  it("AC-2.2 an event without plannerSessionId in the old span is never deleted", async () => {
    plannerEvents = [ev("gev-gone1", "03", "gone1"), ev("gev-manual", "03")];
    await moveTueToThu();
    expect(dels()).toContain("gev-gone1"); // the sweep did reach the old span
    expect(dels()).not.toContain("gev-manual");
  });

  it("AC-2.3 the events-list timeMin/timeMax include the old start and end", async () => {
    await moveTueToThu();
    const l = lists();
    expect(l.length).toBeGreaterThan(0);
    const min = Math.min(...l.map((c) => Date.parse(c.url.searchParams.get("timeMin")!)));
    const max = Math.max(...l.map((c) => Date.parse(c.url.searchParams.get("timeMax")!)));
    expect(min).toBeLessThanOrEqual(Date.parse(iso("03", 15)));
    expect(max).toBeGreaterThanOrEqual(Date.parse(iso("03", 16)));
  });

  it("AC-2.4 writePlannedSessions with no rows and opts.sweep still lists and deletes an orphan in that span", async () => {
    plannerEvents = [ev("gev-gone1", "03", "gone1"), ev("gev-manual", "03")];
    const { writePlannedSessions } = await import("@/lib/integrations/google/planner-calendar");
    const w = writePlannedSessions as unknown as (u: { id: string }, r: unknown[], o: unknown) => Promise<{ status: string }>;
    await w({ id: U }, [], { db: db(), sweep: { from: iso("03", 0), to: iso("04", 0) } });
    expect(lists()).toHaveLength(1);
    expect(dels()).toEqual(["gev-gone1"]);
  });
});
