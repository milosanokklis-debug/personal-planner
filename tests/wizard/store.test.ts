// Interfaces pinned here (implementer follows these):
//  migration  src/lib/db/migrations/wizard-0001-setup.sql (tables wizard_progress, essential_rules, task_blocks), sorted after every other migration
//  service    @/lib/wizard  -> getWizardState(db,uid), saveStep(db,uid,step,payload), completeWizard(db,uid), restartWizard(db,uid)
//             step = "essentials"|"meals-sleep"|"tasks"|"obligations"|"goals"; saveStep throws WizardInputError-like Error on invalid input
//  wizard-created events: events rows with source='wizard' (essentials step: kind 'event'; obligations step: kind 'obligation')
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate, openDb, MIGRATIONS_DIR } from "@/lib/db";
import { removeMissing } from "@/lib/integrations/store";
import { PUSH_SQL } from "@/lib/integrations/google/planner-calendar";

const user = (db: ReturnType<typeof openDb>, id: string) =>
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
const fresh = () => { const db = openDb(":memory:"); migrate(db); user(db, "u1"); user(db, "u2"); return db; };
const cols = (db: ReturnType<typeof openDb>, t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);

describe("wizard migration (AC-2.4)", () => {
  it("AC-2.4 fresh DB has the three wizard tables with the planned columns", () => {
    const db = fresh();
    expect(cols(db, "wizard_progress")).toEqual(expect.arrayContaining(["user_id", "current_step", "status", "steps_done", "updated_at"]));
    expect(cols(db, "essential_rules")).toEqual(expect.arrayContaining(["id", "user_id", "calendar_id", "match_kind", "match_value", "essential", "created_at"]));
    expect(cols(db, "task_blocks")).toEqual(expect.arrayContaining(["id", "user_id", "kind", "label", "days", "start_min", "end_min", "max_block_min", "sources", "created_at"]));
  });

  it("AC-2.4 wizard-* migration runs after every other migration", () => {
    const db = fresh();
    const names = (db.prepare("SELECT name FROM _migrations ORDER BY rowid").all() as { name: string }[]).map((r) => r.name);
    expect(names.at(-1)).toBe("wizard-0002-todo-kind.sql");
  });

  it("AC-2.4 a DB at main's schema upgrades without losing data", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      for (const f of readdirSync(dir)) if (f.startsWith("wizard-")) rmSync(join(dir, f));
      const db = openDb(":memory:");
      migrate(db, dir);
      user(db, "u1");
      db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end") VALUES('e1','u1','google','x','Keep me','2026-11-11T10:00:00Z','2026-11-11T11:00:00Z')`).run();
      db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('g1','u1','personal','Read')").run();
      migrate(db); // full dir: only the wizard migration is new
      expect(db.prepare("SELECT title FROM events WHERE id='e1'").get()).toEqual({ title: "Keep me" });
      expect(db.prepare("SELECT title FROM goals WHERE id='g1'").get()).toEqual({ title: "Read" });
      expect(cols(db, "wizard_progress").length).toBeGreaterThan(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("wizard store (AC-2.1)", () => {
  it("AC-2.1 no progress row means not started: step 1, in_progress, nothing done", async () => {
    const { getWizardState } = await import("@/lib/wizard");
    const s = getWizardState(fresh(), "u1");
    expect(s).toMatchObject({ currentStep: 1, status: "in_progress", stepsDone: [] });
  });

  it("AC-2.1 saveStep persists each step, advances currentStep and records stepsDone", async () => {
    const { getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    saveStep(db, "u1", "essentials", { rules: [{ kind: "title", value: "standup", essential: true }], events: [] });
    saveStep(db, "u1", "meals-sleep", { sleep: { start: "23:00", end: "07:00", minHours: 7 }, routines: { breakfast: { start: "07:00", end: "09:00", minMin: 15 } } });
    const s = getWizardState(db, "u1");
    expect(s.currentStep).toBe(3);
    expect(s.stepsDone).toEqual([1, 2]);
    expect(s.data.essentials.rules).toEqual([expect.objectContaining({ kind: "title", value: "standup", essential: true })]);
    expect(s.data.mealsSleep.sleep).toMatchObject({ start: "23:00", end: "07:00" });
    saveStep(db, "u1", "tasks", { blocks: [{ kind: "homework", label: "HW", days: [1, 3], startMin: 600, endMin: 720, sources: [{ type: "canvas", linked_account_id: "acc1" }] }] });
    saveStep(db, "u1", "obligations", { events: [{ title: "Shift", start: "2026-11-12T13:00:00Z", end: "2026-11-12T17:00:00Z" }] });
    saveStep(db, "u1", "goals", { goals: [{ title: "Learn piano", kind: "personal", durationMin: 30, frequency: "weekly" }], freeFloorMin: 90 });
    const done = getWizardState(db, "u1");
    expect(done.stepsDone).toEqual([1, 2, 3, 4, 5]);
    expect(done.data.tasks.blocks[0]).toMatchObject({ kind: "homework", label: "HW", days: [1, 3], startMin: 600, endMin: 720, maxBlockMin: 90, sources: [{ type: "canvas", linked_account_id: "acc1" }] });
    expect(done.data.obligations.events[0]).toMatchObject({ title: "Shift" });
    expect(done.data.goals).toMatchObject({ freeFloorMin: 90 });
    expect(done.data.goals.goals[0]).toMatchObject({ title: "Learn piano" });
  });

  it("AC-2.1 meals-sleep reuses the routines store and goals reuse goals/user_profile.freeFloorMin", async () => {
    const { saveStep } = await import("@/lib/wizard");
    const { getStoredProfile } = await import("@/lib/memory/profile");
    const db = fresh();
    saveStep(db, "u1", "meals-sleep", { sleep: { start: "23:30", end: "07:30", minHours: 7 }, routines: { lunch: { start: "12:00", end: "13:30", minMin: 30 } } });
    saveStep(db, "u1", "goals", { goals: [{ title: "Run", kind: "personal", durationMin: 30, frequency: "weekly" }], freeFloorMin: 75 });
    const p = getStoredProfile(db, "u1") as { sleep: { start: string }; routines: { lunch: { start: string } }; freeFloorMin: number };
    expect(p.sleep.start).toBe("23:30");
    expect(p.routines.lunch.start).toBe("12:00");
    expect(p.freeFloorMin).toBe(75);
    expect(db.prepare("SELECT title FROM goals WHERE user_id='u1'").all()).toEqual([{ title: "Run" }]);
  });

  it("AC-2.1 users are isolated", async () => {
    const { getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    saveStep(db, "u1", "tasks", { blocks: [{ kind: "homework", label: "Mine", days: [2], startMin: 600, endMin: 700, sources: [] }] });
    saveStep(db, "u1", "obligations", { events: [{ title: "Mine", start: "2026-11-12T13:00:00Z", end: "2026-11-12T14:00:00Z" }] });
    const s = getWizardState(db, "u2");
    expect(s.data.tasks.blocks).toEqual([]);
    expect(s.data.obligations.events).toEqual([]);
    expect(s.stepsDone).toEqual([]);
  });

  it("AC-2.1 invalid input is rejected and saves nothing, anywhere", async () => {
    const { getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    const counts = () => ["essential_rules", "task_blocks", "goals", "user_profile", "events", "wizard_progress"].map((t) => (db.prepare(`SELECT count(*) n FROM ${t}`).get() as { n: number }).n);
    const before = counts();
    const bad: [string, unknown][] = [
      ["meals-sleep", { sleep: { start: "25:00", end: "07:00", minHours: 7 }, routines: { lunch: { start: "12:00", end: "13:00", minMin: 30 } } }],
      ["tasks", { blocks: [{ kind: "homework", label: "ok", days: [1], startMin: 600, endMin: 700, sources: [] }, { kind: "homework", label: "x", days: [9], startMin: 600, endMin: 700, sources: [] }] }],
      ["tasks", { blocks: [{ kind: "homework", label: "x", days: [1], startMin: 700, endMin: 600, sources: [] }] }],
      ["goals", { goals: [{ title: "Fine", kind: "personal" }, { title: "", kind: "personal" }], freeFloorMin: 60 }],
      ["essentials", { rules: [{ kind: "title", value: "ok", essential: true }, { kind: "bogus", value: "x", essential: true }], events: [{ title: "Ev", start: "2026-11-13T13:00:00Z", end: "2026-11-13T14:00:00Z" }] }],
      ["obligations", { events: [{ title: "ok", start: "2026-11-12T13:00:00Z", end: "2026-11-12T14:00:00Z" }, { title: "bad", start: "nope", end: "2026-11-12T14:00:00Z" }] }],
    ];
    for (const [step, payload] of bad) expect(() => saveStep(db, "u1", step as never, payload as never)).toThrow();
    expect(counts()).toEqual(before);
    expect(getWizardState(db, "u1").stepsDone).toEqual([]);
  });

  it("AC-2.1 saving each step twice creates no duplicates", async () => {
    const { getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    const run = () => {
      saveStep(db, "u1", "essentials", { rules: [{ kind: "title", value: "standup", essential: true }], events: [{ title: "Gym class", start: "2026-11-13T13:00:00Z", end: "2026-11-13T14:00:00Z" }] });
      saveStep(db, "u1", "meals-sleep", { sleep: { start: "23:00", end: "07:00", minHours: 7 }, routines: { lunch: { start: "12:00", end: "13:00", minMin: 30 } } });
      saveStep(db, "u1", "tasks", { blocks: [{ kind: "homework", label: "HW", days: [1], startMin: 600, endMin: 720, sources: [] }] });
      saveStep(db, "u1", "obligations", { events: [{ title: "Shift", start: "2026-11-12T13:00:00Z", end: "2026-11-12T17:00:00Z" }] });
      saveStep(db, "u1", "goals", { goals: [{ title: "Piano", kind: "personal", durationMin: 30, frequency: "weekly" }], freeFloorMin: 60 });
    };
    run(); run();
    const n = (t: string, w = "user_id='u1'") => (db.prepare(`SELECT count(*) n FROM ${t} WHERE ${w}`).get() as { n: number }).n;
    expect([n("essential_rules"), n("task_blocks"), n("goals"), n("events", "source='wizard' AND kind='event'"), n("events", "source='wizard' AND kind='obligation'")]).toEqual([1, 1, 1, 1, 1]);
    expect(getWizardState(db, "u1").stepsDone).toEqual([1, 2, 3, 4, 5]);
  });

  it("AC-2.1 re-saving an earlier step never shrinks stepsDone or moves currentStep back", async () => {
    const { getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    for (const [step, p] of [
      ["essentials", { rules: [], events: [] }],
      ["meals-sleep", { sleep: { start: "23:00", end: "07:00", minHours: 7 } }],
      ["tasks", { blocks: [] }],
    ] as const) saveStep(db, "u1", step, p as never);
    expect(getWizardState(db, "u1")).toMatchObject({ currentStep: 4, stepsDone: [1, 2, 3] });
    saveStep(db, "u1", "essentials", { rules: [{ kind: "title", value: "again", essential: true }], events: [] });
    expect(getWizardState(db, "u1")).toMatchObject({ currentStep: 4, stepsDone: [1, 2, 3] });
  });

  it("AC-2.1 complete sets status completed; restart keeps data and stepsDone, status in_progress, step 1", async () => {
    const { completeWizard, restartWizard, getWizardState, saveStep } = await import("@/lib/wizard");
    const db = fresh();
    saveStep(db, "u1", "essentials", { rules: [], events: [] });
    saveStep(db, "u1", "meals-sleep", { sleep: { start: "23:00", end: "07:00", minHours: 7 } });
    saveStep(db, "u1", "tasks", { blocks: [{ kind: "homework", label: "Keep", days: [2], startMin: 600, endMin: 700, sources: [] }] });
    completeWizard(db, "u1");
    expect(getWizardState(db, "u1").status).toBe("completed");
    restartWizard(db, "u1");
    const s = getWizardState(db, "u1");
    expect(s).toMatchObject({ status: "in_progress", currentStep: 1, stepsDone: [1, 2, 3] });
    expect(s.data.tasks.blocks[0]).toMatchObject({ label: "Keep" });
  });
});

describe("wizard-created events (AC-2.3)", () => {
  it("AC-2.3 survive removeMissing (any prefix) while synced events are still removed", async () => {
    const { saveStep } = await import("@/lib/wizard");
    const db = fresh();
    saveStep(db, "u1", "obligations", { events: [{ title: "Shift", start: "2026-11-12T13:00:00Z", end: "2026-11-12T17:00:00Z" }] });
    saveStep(db, "u1", "essentials", { rules: [], events: [{ title: "Gym class", start: "2026-11-13T13:00:00Z", end: "2026-11-13T14:00:00Z" }] });
    db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end") VALUES('g1','u1','google','cal:1','Old','2026-11-12T10:00:00Z','2026-11-12T11:00:00Z')`).run();
    expect(db.prepare("SELECT count(*) n FROM events WHERE source='wizard'").get()).toEqual({ n: 2 });
    removeMissing(db, "u1", "wizard", "", []);
    removeMissing(db, "u1", "google", "cal:", []);
    expect(db.prepare("SELECT count(*) n FROM events WHERE source='wizard'").get()).toEqual({ n: 2 });
    expect(db.prepare("SELECT count(*) n FROM events WHERE source='google'").get()).toEqual({ n: 0 });
  });

  it("AC-2.3 PUSH_SQL never selects a wizard-sourced row, even with a null category", () => {
    const db = fresh();
    const q = (src: string, cat: string | null) =>
      (db.prepare(`SELECT ${PUSH_SQL} AS p FROM (SELECT ? AS source, ? AS category)`).get(src, cat) as { p: number }).p;
    expect(q("wizard", null)).toBe(0);
    expect(q("wizard", "fixed")).toBe(0);
    expect(q("user", "fixed")).toBe(1); // existing rule unchanged
    expect(q("deterministic", "task")).toBe(1);
  });
});
