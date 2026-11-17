process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { addUser } from "../fixtures/judgment/week";

// Clear Google write errors (AC-3.1) and one log line per planner write run (AC-3.2).
const h = vi.hoisted(() => ({ result: undefined as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => ({ id: "u1" }), getCurrentUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/triage/replan", async (orig) => ({ ...(await orig<typeof import("@/lib/triage/replan")>()), scheduleReplan: () => {} }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: async () => ({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } }),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: async () => ({ ok: true, data: { warnings: [], questions: [] } }) }));
// Planner path gets the mocked result; the direct 403 tests call the real module.
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => h.result }));

const U = "u1";
const NOW = new Date("2026-02-02T09:00:00.000Z");
const CAL = "c_planner@group.calendar.google.com";
const db = () => getDb();
type Reply = { status?: number; body?: unknown } | undefined;

function stub(over: (m: string, p: string) => Reply) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const m = (init?.method ?? "GET").toUpperCase();
    const p = decodeURIComponent(url.pathname);
    const r = over(m, p) ?? (m === "GET" && /calendarList$/.test(p) ? { body: { items: [] } } : m === "GET" ? { body: { items: [] } } : m === "POST" && /\/events$/.test(p) ? { body: { id: "g1" } } : { body: {} });
    const st = r.status ?? 200;
    return new Response(st === 204 ? null : JSON.stringify(r.body ?? {}), { status: st, headers: { "content-type": "application/json" } });
  });
}
async function seed(meta: object) {
  const { encrypt } = await import("@/lib/crypto");
  db()
    .prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,access_token_enc,refresh_token_enc,expires_at,meta) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("acct1", U, "google", "sub-acct1", "a@example.com", encrypt("tok-secret"), encrypt("r"), "2099-01-01T00:00:00.000Z", JSON.stringify(meta));
}
const sess = () => {
  db().prepare("INSERT INTO planned_sessions(id,user_id,title,start,end,status) VALUES('s1',?,?,?,?,'planned')").run(U, "Study s1", "2026-03-12T09:00:00.000Z", "2026-03-12T10:00:00.000Z");
  return [{ id: "s1", title: "Study s1", start: "2026-03-12T09:00:00.000Z", end: "2026-03-12T10:00:00.000Z" }];
};
const write = async () => (await import("@/lib/integrations/google/planner-calendar")).writePlannedSessions({ id: U }, sess(), { db: db() });
const F = { status: 403, body: { error: { message: "SECRET-BODY" } } };

beforeEach(() => {
  migrate(db());
  for (const t of ["planned_sessions", "todos", "events", "calendars", "linked_accounts", "user_settings", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  addUser(db(), U);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("AC-3.1 clear Google write errors", () => {
  it("AC-3.1 calendar create 403 explains the missing scope and the manual Planner calendar, without the response body", async () => {
    await seed({});
    stub((m, p) => (m === "POST" && /\/calendars$/.test(p) ? F : undefined));
    const r = await write();
    expect(r.status).toBe("error");
    expect(r.error).toContain("Planner calendar not found and cannot be created with the granted scopes");
    expect(r.error).toContain('create a calendar named "Planner"');
    expect(r.error).not.toContain("SECRET-BODY");
  });

  it("AC-3.1 calendarList 403 names the call", async () => {
    await seed({});
    stub((m, p) => (m === "GET" && /calendarList$/.test(p) ? F : undefined));
    const r = await write();
    expect(r.status).toBe("error");
    expect(r.error).toContain("list calendars failed: HTTP 403");
    expect(r.error).not.toContain("SECRET-BODY");
  });

  it("AC-3.1 events list 403 names the call", async () => {
    await seed({ plannerCalendarId: CAL });
    stub((m, p) => (m === "GET" && /\/events$/.test(p) ? F : undefined));
    const r = await write();
    expect(r.status).toBe("error");
    expect(r.error).toContain("list events failed: HTTP 403");
    expect(r.error).not.toContain("SECRET-BODY");
  });

  it("AC-3.1 event create 403 names the call", async () => {
    await seed({ plannerCalendarId: CAL });
    stub((m, p) => (m === "POST" && /\/events$/.test(p) ? F : undefined));
    const r = await write();
    expect(r.status).toBe("error");
    const all = [r.error, ...r.errors].join(" | ");
    expect(all).toContain("create event failed: HTTP 403");
    expect(all).not.toContain("SECRET-BODY");
  });
});

describe("AC-3.2 one log line per planner write run", () => {
  const run = async (result: unknown) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    storeDefaultRoutines(db(), U);
    db().prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run("us1", U, "America/New_York", "{}");
    db()
      .prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES('a1',?,?,?,?,'planned',1,'user','fixed')`)
      .run(U, "Secret Title XYZ", "2026-02-03T15:00:00.000Z", "2026-02-03T16:00:00.000Z");
    h.result = result;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const out = await runPlanner({ id: U, email: "u1@example.com" }, { runId: "r1", trigger: "manual", now: NOW, db: db() });
    return { out, lines: log.mock.calls.map((c) => c.join(" ")) };
  };

  it("AC-3.2 ok logs one line with status and created/updated/deleted counts, no titles", async () => {
    const { lines } = await run({ status: "ok", created: 3, updated: 2, deleted: 1, errors: [] });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ok/);
    expect(lines[0]).toMatch(/created\D*3/);
    expect(lines[0]).toMatch(/updated\D*2/);
    expect(lines[0]).toMatch(/deleted\D*1/);
    expect(lines[0]).not.toContain("Secret Title XYZ");
    expect(lines[0]).not.toContain("tok-secret");
  });

  it("AC-3.2 skipped logs one line with the status", async () => {
    const { lines } = await run({ status: "skipped", created: 0, updated: 0, deleted: 0, errors: [] });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/skipped/);
  });

  it("AC-3.2 error logs one line with the error text and the run-summary warning is still returned", async () => {
    const e = "list calendars failed: HTTP 403";
    const { lines, out } = await run({ status: "error", created: 0, updated: 0, deleted: 0, errors: [e], error: e });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(e);
    expect(lines[0]).not.toContain("Secret Title XYZ");
    expect(JSON.stringify(out)).toContain(e);
  });
});
