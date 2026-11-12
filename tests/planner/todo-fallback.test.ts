import { randomUUID } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runForUser } from "@/lib/scheduler/run";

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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
};
const goal = (db: Db, title: string, kind: string, pref: string) =>
  db.prepare("INSERT INTO goals(id,user_id,kind,title,duration_min,frequency,preferred_times,priority) VALUES(?,?,?,?,?,?,?,?)").run(
    randomUUID(), A, kind, title, 60, "daily", pref, 1,
  );
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];

describe("planner todo fallback", () => {
  it("AC-3.1 deterministic fallback links one todo to each deterministic session", async () => {
    const db = setup();
    goal(db, "Gym", "gym", "afternoons");
    goal(db, "Study", "homework", "evenings");
    await runForUser({ id: A, email: "a@x.test" }, "manual", {
      db, now: () => NOW, runSync: async () => ({ status: "skipped" as const }),
    });
    const sessions = all(db, 'SELECT * FROM planned_sessions WHERE user_id=? AND source=? ORDER BY "start"', A, "deterministic");
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const todos = all(db, "SELECT * FROM todos WHERE user_id=?", A);
    expect(todos).toHaveLength(sessions.length);
    expect(todos.map((t) => t.session_id).sort()).toEqual(sessions.map((s) => s.id as string).sort());
  });

  it("AC-3.4 fallback over a multi-day plan creates a linked todo per session on every ET day", async () => {
    const db = setup();
    goal(db, "Gym", "gym", "afternoons");
    await runForUser({ id: A, email: "a@x.test" }, "manual", {
      db, now: () => NOW, runSync: async () => ({ status: "skipped" as const }),
    });
    const sessions = all(db, 'SELECT * FROM planned_sessions WHERE user_id=? AND source=? ORDER BY "start"', A, "deterministic");
    const days = new Set(sessions.map((s) => new Date(new Date(s.start as string).getTime() - 5 * 3600e3).toISOString().slice(0, 10)));
    expect(days.size).toBeGreaterThanOrEqual(3);
    const todos = all(db, "SELECT * FROM todos WHERE user_id=?", A);
    expect(todos).toHaveLength(sessions.length);
    expect(todos.map((t) => t.session_id).sort()).toEqual(sessions.map((s) => s.id as string).sort());
  });
});
