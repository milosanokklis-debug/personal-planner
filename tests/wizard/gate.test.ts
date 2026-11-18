// Interface pinned: @/lib/wizard/gate  wizardScope(db, userId) -> { essentials:true, mealsSleep, tasks, obligations, goals } booleans.
// No wizard_progress row = NOT started (gated to essentials only); users without a row are gated too. Existing planner tests will seed a completed row.
// status 'completed' = everything. The gate follows status + steps_done only, never current_step.
// buildPlanFrame and runPlanner (so ensureFirstPlan, scheduler and manual runs) build only what the scope allows.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";
import { ensureFirstPlan } from "@/app/(app)/calendar/first-plan";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({ ...(await orig<typeof import("@/lib/agent/extractor")>()), runExtractor: (...a: unknown[]) => h.ext(...a) }));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));
beforeEach(() => {
  h.ext.mockReset().mockResolvedValue({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
});

const U = "u-gate";
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 New York
type Db = ReturnType<typeof openDb>;
const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, U);
  addAccount(db, U);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), U, "America/New_York", "{}");
  storeDefaultRoutines(db, U); // sleep + meals + shower + workout stored
  addEvent(db, U, { key: "lec", title: "CS 101 Lecture", start: "2026-02-02T16:00:00Z" });
  db.prepare("INSERT INTO todos(id,user_id,title,source,due_at,estimate_min) VALUES('t1',?,?,?,?,?)").run(U, "Write essay", "manual", "2026-02-04T20:00:00Z", 60);
  db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES('tb1',?,?,?,?,?,?,?,?)").run(U, "task", "Tasks", "[0,1,2,3,4,5,6]", 0, 1440, 90, "[]"); // task work only lands in a task block
  db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency) VALUES('g1',?,?,?,?,?)").run(U, "gym", "Gym", 60, "3x/week");
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",kind) VALUES('ob1',?,?,?,?,?,?,?)`).run(U, "wizard", "ob1", "Night shift", "2026-02-03T22:00:00Z", "2026-02-04T02:00:00Z", "obligation");
  return db;
};
const progress = (db: Db, status: "in_progress" | "completed", done: number[], current = Math.min(5, done.length + 1), uid = U) =>
  db.prepare("INSERT OR REPLACE INTO wizard_progress(user_id,current_step,status,steps_done,updated_at) VALUES(?,?,?,?,?)").run(uid, current, status, JSON.stringify(done), new Date().toISOString());
const frame = (db: Db) => buildPlanFrame(db, U, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 3 * 86400000 }).input;
const refs = (db: Db) => { const i = frame(db); return { routines: i.routines.map((r) => r.ref), tasks: i.tasks.map((t) => t.ref), fixed: i.fixed.map((f) => f.title) }; };

describe("wizardScope (AC-2.5)", () => {
  it.each([
    [[], { essentials: true, mealsSleep: false, tasks: false, obligations: false, goals: false }],
    [[1], { essentials: true, mealsSleep: false, tasks: false, obligations: false, goals: false }],
    [[1, 2], { essentials: true, mealsSleep: true, tasks: false, obligations: false, goals: false }],
    [[1, 2, 3], { essentials: true, mealsSleep: true, tasks: true, obligations: false, goals: false }],
    [[1, 2, 3, 4], { essentials: true, mealsSleep: true, tasks: true, obligations: true, goals: false }],
    [[1, 2, 3, 4, 5], { essentials: true, mealsSleep: true, tasks: true, obligations: true, goals: true }],
  ])("AC-2.5 in_progress steps_done %j", async (done, want) => {
    const { wizardScope } = await import("@/lib/wizard/gate");
    const db = setup();
    progress(db, "in_progress", done);
    expect(wizardScope(db, U)).toEqual(want);
  });
  it("AC-2.5 the gate ignores current_step: after a restart (in_progress, step 1, steps_done [1,2,3]) the scope is kept", async () => {
    const { wizardScope } = await import("@/lib/wizard/gate");
    const db = setup();
    progress(db, "in_progress", [1, 2, 3], 1);
    expect(wizardScope(db, U)).toEqual({ essentials: true, mealsSleep: true, tasks: true, obligations: false, goals: false });
    progress(db, "in_progress", [], 5);
    expect(wizardScope(db, U)).toEqual({ essentials: true, mealsSleep: false, tasks: false, obligations: false, goals: false });
  });
  it("AC-2.5 completed means everything even with steps_done [] or current_step 1", async () => {
    const { wizardScope } = await import("@/lib/wizard/gate");
    const db = setup();
    progress(db, "completed", [], 1);
    expect(wizardScope(db, U)).toEqual({ essentials: true, mealsSleep: true, tasks: true, obligations: true, goals: true });
  });
  it("AC-2.5 scope is per user: another user's row or lack of one does not leak", async () => {
    const { wizardScope } = await import("@/lib/wizard/gate");
    const db = setup();
    addUser(db, "other");
    progress(db, "completed", [1, 2, 3, 4, 5], 5, "other");
    expect(wizardScope(db, U)).toMatchObject({ mealsSleep: false, goals: false });
    progress(db, "in_progress", [1, 2], 3);
    expect(wizardScope(db, "other")).toMatchObject({ goals: true });
    expect(wizardScope(db, U)).toMatchObject({ mealsSleep: true, tasks: false });
    addUser(db, "third");
    expect(wizardScope(db, "third")).toEqual({ essentials: true, mealsSleep: false, tasks: false, obligations: false, goals: false });
  });
  it("AC-2.5 no row = not started; completed = everything", async () => {
    const { wizardScope } = await import("@/lib/wizard/gate");
    const db = setup();
    expect(wizardScope(db, U)).toMatchObject({ essentials: true, mealsSleep: false, goals: false });
    progress(db, "completed", [1, 2, 3, 4, 5]);
    expect(wizardScope(db, U)).toEqual({ essentials: true, mealsSleep: true, tasks: true, obligations: true, goals: true });
  });
});

describe("plan frame gating (AC-2.5)", () => {
  it("AC-2.5 not started: essentials only (no routines, tasks, obligations, goals)", () => {
    const r = refs(setup());
    expect(r.fixed).toContain("CS 101 Lecture");
    expect(r.routines).toEqual([]);
    expect(r.tasks).toEqual([]);
    expect(r.fixed).not.toContain("Night shift");
  });
  it("AC-2.5 after step 2: sleep and meals routines appear, nothing else", () => {
    const db = setup(); progress(db, "in_progress", [1, 2]);
    const r = refs(db);
    expect(r.routines).toEqual(expect.arrayContaining(["routine:sleep", "routine:breakfast"]));
    expect(r.routines).not.toContain("routine:workout");
    expect(r.routines).not.toContain("goal:g1");
    expect(r.tasks).toEqual([]);
    expect(r.fixed).not.toContain("Night shift");
  });
  it("AC-2.5 after step 3: tasks are placed (not obligations or goals); step 2 alone places none", () => {
    const db = setup(); progress(db, "in_progress", [1, 2, 3]);
    const r = refs(db);
    expect(r.tasks).toContain("t1");
    expect(r.fixed).not.toContain("Night shift");
    expect(r.routines).not.toContain("goal:g1");
  });
  it("AC-2.5 after a restart (in_progress, current_step 1, steps_done [1,2,3,4,5]) goals are still planned", () => {
    const db = setup(); progress(db, "in_progress", [1, 2, 3, 4, 5], 1);
    const r = refs(db);
    expect(r.routines).toContain("goal:g1");
    expect(r.fixed).toContain("Night shift");
    expect(r.tasks).toContain("t1");
  });
  it("AC-2.5 a completed row with steps_done [] plans goals", () => {
    const db = setup(); progress(db, "completed", [], 1);
    expect(refs(db).routines).toContain("goal:g1");
  });
  it("AC-2.5 after step 4: obligations are fixed anchors", () => {
    const db = setup(); progress(db, "in_progress", [1, 2, 3]);
    expect(refs(db).fixed).not.toContain("Night shift");
    progress(db, "in_progress", [1, 2, 3, 4]);
    expect(refs(db).fixed).toContain("Night shift");
  });
  it("AC-2.5 after step 5 (or completed): goals are planned", () => {
    const db = setup(); progress(db, "in_progress", [1, 2, 3, 4]);
    expect(refs(db).routines).not.toContain("goal:g1");
    progress(db, "completed", [1, 2, 3, 4, 5]);
    expect(refs(db).routines).toContain("goal:g1");
  });
});

describe("runs and first plan (AC-2.5)", () => {
  const sessions = (db: Db) => db.prepare("SELECT title, category FROM planned_sessions WHERE user_id=?").all(U) as { title: string; category: string }[];
  const run = (db: Db) => runForUser({ id: U, email: `${U}@x.test` }, "manual", { db, now: () => NOW, runSync: async () => ({ status: "skipped" as const }) });

  it("AC-2.5 a manual run for a not-started user places no routines or tasks", async () => {
    const db = setup();
    await run(db);
    expect(sessions(db).filter((s) => s.category === "routine" || s.category === "task")).toEqual([]);
  });
  it("AC-2.5 a manual run after step 2 places routines but still no tasks", async () => {
    const db = setup(); progress(db, "in_progress", [1, 2]);
    await run(db);
    const s = sessions(db);
    expect(s.some((x) => x.category === "routine")).toBe(true);
    expect(s.some((x) => x.category === "task")).toBe(false);
  });
  it("AC-2.5 a completed user plans as before (routines and tasks)", async () => {
    const db = setup(); progress(db, "completed", [1, 2, 3, 4, 5]);
    await run(db);
    const s = sessions(db);
    expect(s.some((x) => x.category === "routine")).toBe(true);
    expect(s.some((x) => x.category === "task")).toBe(true);
  });
  it("AC-2.5 ensureFirstPlan still runs for an in-progress wizard user (essentials always) and the gated plan stays minimal", async () => {
    const db = setup(); progress(db, "in_progress", [1]);
    await ensureFirstPlan(db, U);
    expect(db.prepare("SELECT count(*) n FROM agent_runs WHERE user_id=?").get(U)).toEqual({ n: 1 });
    expect(sessions(db).filter((s) => s.category === "routine" || s.category === "task")).toEqual([]);
  });
});
