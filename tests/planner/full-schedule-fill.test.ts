import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";
import { createTodo } from "@/lib/todos";

// "Full schedule": every minute of the plan window is accounted for. Extractor and reviewer fail (exit-nonzero) so the
// rule-based fallback runs, as in tests/planner/run.test.ts. Events are not stored as sessions, so coverage is the
// union of the events table and planned_sessions.

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-11-12T15:00:00.000Z"); // Thursday 10:00 ET
const SUN = new Date("2026-11-15T15:00:00.000Z"); // Sunday 10:00 ET
const WEND = Date.parse("2026-11-20T05:00:00.000Z"); // end of ET day 2026-11-19 (NOW + 7 days)
const FAKE = join(process.cwd(), "tests/fixtures/planner/fake-claude.mjs");

let dir: string;
const saved = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "planner-fill-"));
  copyFileSync(FAKE, join(dir, "fake-claude.mjs"));
  chmodSync(join(dir, "fake-claude.mjs"), 0o755);
  process.env.PLANNER_CLAUDE_BIN = join(dir, "fake-claude.mjs");
  process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
});
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
  vi.doUnmock("@/lib/scheduler/run");
  vi.doUnmock("@/lib/auth/session");
  vi.doUnmock("@/lib/integrations/ics-source");
});

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run(A, "g-a", "a@x.test", "a", "p");
  db.prepare("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(A); // finished setup wizard: plan everything
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  storeDefaultRoutines(db, A);
  return db;
};
const event = (db: Db, start: string, end: string, title = "Event") =>
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?)`).run(
    randomUUID(), A, "google", randomUUID(), title, start, end, "{}",
  );
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start"', A);
const run = async (db: Db, now: Date) => {
  const id = await runForUser(USER, "manual", { db, now: () => now, runSync: async () => ({ status: "skipped" as const }) });
  return db.prepare("SELECT status, summary FROM agent_runs WHERE id=?").get(id) as { status: string; summary: string };
};
const etDay = (iso: string) => new Date(Date.parse(iso) - 5 * 3600e3).toISOString().slice(0, 10); // EST, valid after Nov 1

/** Uncovered gaps (>= 5 min) in [from, to) given events and sessions. */
function gaps(db: Db, from: number, to: number) {
  const iv = [...all(db, "SELECT start, end FROM events WHERE user_id=?", A), ...sessions(db)]
    .map((r) => [Date.parse(r.start as string), Date.parse(r.end as string)] as const)
    .sort((a, b) => a[0] - b[0]);
  const out: string[] = [];
  let at = from;
  for (const [s, e] of iv) {
    if (s > at && Math.min(s, to) - at >= 5 * 60_000) out.push(`${new Date(at).toISOString()}..${new Date(Math.min(s, to)).toISOString()}`);
    at = Math.max(at, e);
  }
  if (to - at >= 5 * 60_000) out.push(`${new Date(at).toISOString()}..${new Date(to).toISOString()}`);
  return out;
}

const OK = /sleep|meal|breakfast|lunch|dinner|shower|workout|free|task|routine|work|chore|commute|study|class/i;
const ms = (r: Row, k: string) => Date.parse(r[k] as string);
const label = (r: Row) => `${r.title} ${r.category}`;

/** Non-vacuous well-formedness: known kinds, no overlaps, sleep + meal daily, and no filler: gaps stay empty. */
function wellFormed(db: Db, from: number, to: number) {
  const s = sessions(db);
  expect(s.length, "sessions written").toBeGreaterThan(20);
  for (const x of s) expect(label(x), "session kind").toMatch(OK);
  const ev = all(db, "SELECT start, end, title FROM events WHERE user_id=?", A);
  const iv = [...s.map((x) => ({ a: ms(x, "start"), b: ms(x, "end"), n: label(x) })), ...ev.map((x) => ({ a: ms(x, "start"), b: ms(x, "end"), n: `event ${x.title}` }))].sort((p, q) => p.a - q.a);
  for (let i = 1; i < iv.length; i++) expect(iv[i].a, `${iv[i - 1].n} overlaps ${iv[i].n}`).toBeGreaterThanOrEqual(Math.max(...iv.slice(0, i).map((y) => y.b)));
  for (const d of ["2026-11-13", "2026-11-14", "2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19"]) {
    const day = s.filter((x) => etDay(x.start as string) === d);
    expect(day.some((x) => /sleep/i.test(label(x))), `sleep on ${d}`).toBe(true);
    expect(day.some((x) => /meal|breakfast|lunch|dinner/i.test(label(x))), `meal on ${d}`).toBe(true);
  }
  expect(s.filter((y) => /free|wellbeing|social|recovery/i.test(label(y))).map(label), "filler blocks").toEqual([]);
  expect(gaps(db, from, to).length, "unscheduled time stays empty").toBeGreaterThan(0);
}

describe("full schedule fill", () => {
  it("AC-1.1 a bare user with three events this week gets sleep and meals daily and no filler blocks", async () => {
    const db = setup();
    event(db, "2026-11-12T18:00:00.000Z", "2026-11-12T19:00:00.000Z");
    event(db, "2026-11-13T14:00:00.000Z", "2026-11-13T15:30:00.000Z");
    event(db, "2026-11-14T16:00:00.000Z", "2026-11-14T17:00:00.000Z");
    await run(db, NOW);
    wellFormed(db, NOW.getTime(), WEND);
  });

  it("AC-1.2 an event 22:30-01:00 does not fail the run: sleep placed around it, no filler", async () => {
    const db = setup();
    event(db, "2026-11-13T03:30:00.000Z", "2026-11-13T06:00:00.000Z", "Late event"); // Thu 22:30 - Fri 01:00 ET
    const r = await run(db, NOW);
    expect(r.status).not.toBe("error");
    expect(JSON.parse(r.summary).planner.status).not.toBe("error");
    const s = sessions(db);
    const sleep = s.filter((x) => /sleep/i.test(label(x)));
    const fri = [Date.parse("2026-11-13T06:00:00.000Z"), Date.parse("2026-11-13T15:00:00.000Z")];
    expect(sleep.some((x) => ms(x, "start") < fri[1] && ms(x, "end") > fri[0])).toBe(true);
    const evS = Date.parse("2026-11-13T03:30:00.000Z"), evE = Date.parse("2026-11-13T06:00:00.000Z");
    for (const x of sleep) expect(ms(x, "start") < evE && ms(x, "end") > evS, `sleep ${x.start} overlaps event`).toBe(false);
    wellFormed(db, NOW.getTime(), WEND);
  });

  it("AC-1.3 on Sunday 10:00 each of the next 7 days gets sessions and none is filler", async () => {
    const db = setup();
    await run(db, SUN);
    const end = Date.parse("2026-11-23T05:00:00.000Z"); // end of ET day 2026-11-22
    const days = new Set(sessions(db).map((x) => etDay(x.start as string)));
    for (const d of ["2026-11-15", "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21"]) {
      expect(days.has(d), `no session on ${d}`).toBe(true);
    }
    expect(sessions(db).filter((x) => x.category === "free")).toEqual([]);
    expect(gaps(db, SUN.getTime(), end).length).toBeGreaterThan(0);
  });

  it("AC-1.4 a manual to-do with a due date and no estimate, and one with no due date, both get task blocks inside the window", async () => {
    const db = setup();
    const base = { goal_id: null, session_id: null, priority: null, explainer: null, link_url: null };
    const dated = createTodo(db, A, { ...base, title: "Dated chore", due: "2026-11-14" })!;
    const undated = createTodo(db, A, { ...base, title: "Undated chore", due: null })!;
    // Task work only lands in a task block: one all-day block on every day.
    db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)").run(randomUUID(), A, "task", "Chores", "[0,1,2,3,4,5,6]", 0, 1440, 90, "[]");
    await run(db, NOW);
    const blocks = (id: string) => all(db, "SELECT ps.start, ps.end FROM planned_sessions ps JOIN todos t ON t.session_id = ps.id WHERE ps.user_id=? AND t.id=?", A, id);
    const d = blocks(dated.id), u = blocks(undated.id);
    expect(d.length, "dated manual to-do").toBeGreaterThan(0);
    expect(u.length, "undated manual to-do").toBeGreaterThan(0);
    for (const b of [...d, ...u]) {
      expect(ms(b, "start")).toBeGreaterThanOrEqual(NOW.getTime());
      expect(ms(b, "end")).toBeLessThanOrEqual(WEND);
    }
    const due = Date.parse("2026-11-15T05:00:00.000Z"); // end of ET day 2026-11-14
    for (const b of d) expect(ms(b, "end"), "dated block ends by due date").toBeLessThanOrEqual(due);
  });

  describe("AC-1.5 account sync via API route starts a plan run", () => {
    const origin = "https://planner.example.com";
    const cases = [
      { name: "ics", route: "ics", mod: "ics-source", fn: "addIcsAccount", body: { url: "https://93.184.216.34/c.ics" }, extra: { syncIcs: async () => ({ status: "ok", added: 1, updated: 0, removed: 0 }) } },
      { name: "canvas", route: "canvas", mod: "canvas", fn: "addCanvasAccount", body: { feedUrl: "https://93.184.216.34/c.ics" }, extra: {} },
      { name: "academic", route: "academic", mod: "academic", fn: "addAcademicSource", body: { url: "https://93.184.216.34/a.ics" }, extra: {} },
    ];
    const load = async (c: (typeof cases)[number], add: () => Promise<unknown>) => {
      process.env.DATABASE_PATH = ":memory:";
      process.env.APP_URL = origin;
      process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
      const start = vi.fn(async () => "run-1");
      vi.doMock("@/lib/scheduler/run", () => ({ runForUser: start }));
      vi.doMock("@/lib/auth/session", () => ({
        getCurrentUser: async () => ({ id: A, email: "a@x.test", name: "a", picture: null }),
        requireApiUser: async () => ({ id: A, email: "a@x.test", name: "a", picture: null }),
      }));
      vi.doMock(`@/lib/integrations/${c.mod}`, async (orig: () => Promise<object>) => ({ ...(await orig()), [c.fn]: add, ...c.extra }));
      const { POST } = await import(`@/app/api/integrations/${c.route}/route`);
      const res = await POST(new Request(`${origin}/api/integrations/${c.route}`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(c.body) }));
      return { start, res };
    };
    afterEach(() => {
      for (const m of ["ics-source", "canvas", "academic"]) vi.doUnmock(`@/lib/integrations/${m}`);
    });

    it.each(cases)("$name: success calls runForUser with the user", async (c) => {
      const { start, res } = await load(c, async () => ({ id: "i1" }));
      expect(res.status).toBeLessThan(300);
      await vi.waitFor(() => expect(start).toHaveBeenCalled());
      expect((start.mock.calls[0] as unknown[])[0]).toMatchObject({ id: A });
    });

    it.each(cases)("$name: failed add does not start a run", async (c) => {
      const { start, res } = await load(c, async () => { throw new Error("boom"); });
      expect(res.status).toBeGreaterThanOrEqual(400);
      await new Promise((r) => setTimeout(r, 100)); // negative case: give a wrongly-fired start time to land
      expect(start).not.toHaveBeenCalled();
    });
  });
});
