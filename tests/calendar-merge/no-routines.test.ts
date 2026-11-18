import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { runPlanner } from "@/lib/planner";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, seedTaskBlocks, seedWizardDone } from "../fixtures/judgment/week";

// Calendar merge, no default routines: a routine is placed only when the user stored it (setProfile / set_routine).
// Defaults from DEFAULT_PROFILE never create sleep, meal, shower or workout blocks. The night bound stays a bound.
// Extractor, reviewer and Google writer are fakes (no model, no network); the frame and placement are real.
const NOW = new Date("2026-02-02T15:00:00.000Z"); // Monday 10:00 ET
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const TZ = "America/New_York";
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EMPTY });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
});
afterEach(() => { process.env = { ...saved }; });

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, TZ, "{}");
  const ev = addEvent(db, A, { key: "meet", title: "Team meeting", start: "2026-02-03T15:00:00Z", end: "2026-02-03T16:00:00Z" });
  upsertTriage(db, A, { eventId: ev, class: "essential", contentHash: "h1" });
  return db;
}
const goal = (db: Db, kind: string, title: string, extra: { frequency?: string; deadline?: string; duration?: number } = {}) =>
  db.prepare("INSERT INTO goals(id,user_id,kind,title,frequency,deadline,duration_min,priority) VALUES(?,?,?,?,?,?,?,?)")
    .run(randomUUID(), A, kind, title, extra.frequency ?? null, extra.deadline ?? null, extra.duration ?? 60, 1);
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const ctx = (db: Db) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
const sessions = (db: Db) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start"', A);
const frameRoutines = (db: Db) =>
  buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({ timezone: TZ }), windowEnd: NOW.getTime() + 7 * 86400000 }).input.routines;
const ROUTINE_TEXT = /sleep|breakfast|lunch|dinner|meal|shower|workout/i;
const isRoutineLike = (s: Row) => s.category === "routine" || ROUTINE_TEXT.test(String(s.title));

/** Minutes since local midnight in the user's timezone. */
const localMin = (ms: number) => {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms);
  return Number(p.find((x) => x.type === "hour")?.value) * 60 + Number(p.find((x) => x.type === "minute")?.value);
};
const inNight = (m: number) => m >= 23 * 60 || m < 7 * 60;

describe("calendar merge: no default routines", () => {
  it("AC-4.1 new user with no stored routines, one event and one goal: no sleep, meal, shower or workout block or routine", async () => {
    const db = setup();
    goal(db, "personal", "Write report", { deadline: "2026-02-06T22:00:00.000Z", duration: 60 });
    seedTaskBlocks(db, A, ["personal"]); // the goal is task work, so it needs a task block of its kind
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const s = sessions(db);
    expect(s.length, "the goal is planned").toBeGreaterThan(0);
    expect(s.filter(isRoutineLike).map((x) => `${x.category} ${x.title}`)).toEqual([]);
    const refs = frameRoutines(db).map((r) => `${r.kind}:${r.ref}`);
    expect(refs.filter((r) => /sleep|meal|shower|workout/.test(r))).toEqual([]);
  }, 20000);

  it("AC-4.2 no goal or task block starts or runs between sleepStart and sleepEnd (user timezone)", async () => {
    const db = setup();
    goal(db, "personal", "Write report", { deadline: "2026-02-06T22:00:00.000Z", duration: 120 });
    goal(db, "personal", "Study project", { frequency: "3x/week", duration: 90 });
    db.prepare("INSERT INTO todos(id,user_id,title,source,estimate_min,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "Pay bill", "manual", 30, 1);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const work = sessions(db).filter((s) => !isRoutineLike(s));
    expect(work.length, "work is planned").toBeGreaterThan(0);
    for (const s of work) {
      const a = Date.parse(s.start as string), b = Date.parse(s.end as string);
      expect(localMin(a), `${s.title} starts at ${s.start}`).not.toSatisfy(inNight);
      for (let t = a; t < b; t += 5 * 60_000) expect(inNight(localMin(t)), `${s.title} runs into the night at ${new Date(t).toISOString()}`).toBe(false);
    }
    expect(frameRoutines(db).some((r) => r.kind === "sleep"), "no sleep routine").toBe(false);
  }, 20000);

  it("AC-4.3 routines the user stored via setProfile (lunch window, shower, workout) are placed", async () => {
    const db = setup();
    setProfile(db, A, {
      routines: {
        lunch: { start: "12:00", end: "13:30", minMin: 30 },
        shower: { start: "07:00", end: "08:30", minMin: 15 },
        workout: { start: "17:00", end: "19:00", minMin: 45, perWeek: 3 },
      },
    });
    goal(db, "personal", "Write report", { deadline: "2026-02-06T22:00:00.000Z", duration: 60 });
    seedTaskBlocks(db, A, ["personal"]); // the goal is task work, so it needs a task block of its kind
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const refs = frameRoutines(db).map((r) => r.ref);
    expect(refs).toEqual(expect.arrayContaining(["routine:lunch", "routine:shower", "routine:workout"]));
    expect(refs).not.toContain("routine:breakfast");
    expect(refs).not.toContain("routine:dinner");
    const titles = sessions(db).map((s) => String(s.title));
    for (const t of [/lunch/i, /shower/i, /workout/i]) expect(titles.some((x) => t.test(x)), String(t)).toBe(true);
    expect(titles.some((x) => /breakfast|dinner/i.test(x))).toBe(false);
  }, 20000);

  it("AC-4.4 a gym goal is placed as a goal and no default routine:workout is added", async () => {
    const db = setup();
    const id = randomUUID();
    db.prepare("INSERT INTO goals(id,user_id,kind,title,frequency,duration_min,priority) VALUES(?,?,?,?,?,?,?)").run(id, A, "gym", "Gym", "3x/week", 60, 1);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const refs = frameRoutines(db).map((r) => r.ref);
    expect(refs).toContain(`goal:${id}`);
    expect(refs).not.toContain("routine:workout");
    const s = sessions(db);
    expect(s.filter((x) => x.goal_id === id).length, "gym sessions placed as the goal").toBeGreaterThan(0);
    expect(s.filter((x) => !x.goal_id && /workout/i.test(String(x.title))), "no default workout block").toEqual([]);
  }, 20000);
});
