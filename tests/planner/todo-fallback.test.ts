import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";
import { seedTaskBlocks } from "../fixtures/judgment/week";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const NOW = new Date("2026-11-12T15:00:00.000Z"); // Thursday 10:00 ET
const FAKE = join(process.cwd(), "tests/fixtures/planner/fake-claude.mjs");

let dir: string;
const saved = { ...process.env };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "planner-todo-fb-"));
  copyFileSync(FAKE, join(dir, "fake-claude.mjs"));
  chmodSync(join(dir, "fake-claude.mjs"), 0o755);
  process.env.PLANNER_CLAUDE_BIN = join(dir, "fake-claude.mjs");
  process.env.FAKE_CLAUDE_MODE = "exit-nonzero";
});
afterEach(() => {
  process.env = { ...saved };
  rmSync(dir, { recursive: true, force: true });
  vi.resetModules();
});

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)").run(A, "g-a", "a@x.test", "a", "p");
  db.prepare("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(A); // finished setup wizard: plan everything
  seedTaskBlocks(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
};
const goal = (db: Db, title: string, kind: string, pref: string) =>
  db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,preferred_times,priority) VALUES(?,?,?,?,?,?,?,?)").run(
    randomUUID(), A, kind, title, 60, "daily", pref, 1,
  );
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];

describe("planner fallback placement", () => {
  const runIt = (db: Db) =>
    runForUser({ id: A, email: "a@x.test" }, "manual", { db, now: () => NOW, runSync: async () => ({ status: "skipped" as const }) });

  it("AC-5.2 extractor failure: a daily gym goal and a homework goal are placed by the engine, none by the agent", async () => {
    const db = setup();
    goal(db, "Gym", "gym", "afternoons");
    goal(db, "Study", "homework", "evenings");
    await runIt(db);
    const sessions = all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start"', A);
    expect(sessions.filter((s) => s.source === "agent")).toHaveLength(0);
    expect(sessions.every((s) => s.source === "deterministic" && s.category)).toBe(true);
    const gym = sessions.filter((s) => s.title === "Gym");
    expect(gym.length).toBeGreaterThanOrEqual(3);
    expect(gym.every((s) => s.category === "routine")).toBe(true);
  });

  it("AC-5.2 a daily gym routine lands on every ET day of the multi-day window", async () => {
    const db = setup();
    goal(db, "Gym", "gym", "afternoons");
    await runIt(db);
    const gym = all(db, 'SELECT * FROM planned_sessions WHERE user_id=? AND title=?', A, "Gym");
    const days = new Set(gym.map((s) => new Date(new Date(s.start as string).getTime() - 5 * 3600e3).toISOString().slice(0, 10)));
    expect(days.size).toBeGreaterThanOrEqual(3);
  });

  it("AC-5.7 task to-dos are linked to their session (todo_id and todos.session_id), not one to-do per session", async () => {
    const db = setup();
    db.prepare("INSERT INTO todos(id,user_id,title,source,source_ref,due_at,estimate_min,area) VALUES('t1',?,?,?,?,?,?,?)")
      .run(A, "Essay", "canvas", "cv-1", "2026-11-16T22:00:00.000Z", 90, "school");
    await runIt(db);
    const blocks = all(db, "SELECT id FROM planned_sessions WHERE user_id=? AND todo_id='t1'", A);
    expect(blocks.length).toBeGreaterThan(0);
    const t = db.prepare("SELECT session_id FROM todos WHERE id='t1'").get() as { session_id: string };
    expect(blocks.map((b) => b.id)).toContain(t.session_id);
    expect(all(db, "SELECT 1 FROM todos WHERE user_id=?", A)).toHaveLength(1);
  });
});
