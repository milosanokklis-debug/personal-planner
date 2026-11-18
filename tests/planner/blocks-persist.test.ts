import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { MIGRATIONS_DIR, migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { addUser, seedWizardDone } from "../fixtures/judgment/week";

// Red tests (step 2): merged blocks persist items + block_key, link every to-do, replan credits frozen items.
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
type Item = { ref: string; title: string; minutes: number };
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-02T09:00:00.000Z");
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EMPTY });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
});
afterEach(() => {
  process.env = { ...saved };
});

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-p", title: "Paper", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 60, area: "school" });
  upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-q", title: "Quiz prep", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 45, area: "school" });
  return db;
}
const ctx = (db: Db, now = NOW) => ({ runId: randomUUID(), trigger: "manual" as const, now, db });
const sessions = (db: Db) => db.prepare('SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start", id').all(A) as Row[];
const det = (db: Db) => sessions(db).filter((s) => s.source === "deterministic");
const hw = (db: Db) => det(db).filter((s) => String(s.title).startsWith("Homework: "));
const ms = (v: unknown) => Date.parse(v as string);
const mins = (s: Row) => (ms(s.end) - ms(s.start)) / 60000;
const items = (s: Row): Item[] => JSON.parse(String(s.items ?? "[]"));
const overlap = (a: Row, b: Row) => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
const todoIds = (db: Db) => (db.prepare("SELECT id, title, session_id FROM todos WHERE user_id=?").all(A) as { id: string; title: string; session_id: string | null }[]);

describe("AC-2.1 merged block row", () => {
  it("AC-2.1 apply writes one named Homework row with items JSON, block_key 'homework', category 'task'", async () => {
    const db = setup();
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const rows = hw(db);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.category).toBe("task");
      expect(r.block_key).toBe("homework");
      const it = items(r);
      expect(it.length).toBeGreaterThan(0);
      for (const i of it) {
        expect(typeof i.ref).toBe("string");
        expect(i.title).toBeTruthy();
      }
      expect(it.reduce((s, i) => s + i.minutes, 0)).toBe(mins(r));
      expect(r.todo_id).toBe(it[0].ref);
    }
    expect(rows.flatMap(items).map((i) => i.title).sort()).toEqual(["Paper", "Quiz prep"]);
  });
});

describe("AC-2.2 idempotent apply and to-do links", () => {
  it("AC-2.2 applying the same plan twice adds no rows; every item's to-do points at its row", async () => {
    const db = setup();
    await runPlanner(USER, ctx(db));
    const first = sessions(db).map((s) => s.id);
    await runPlanner(USER, ctx(db));
    expect(sessions(db).map((s) => s.id)).toEqual(first);
    const rows = hw(db);
    expect(rows.length).toBeGreaterThan(0);
    const todos = todoIds(db);
    for (const r of rows) {
      expect(items(r).length).toBeGreaterThan(0);
      for (const i of items(r)) expect(todos.find((t) => t.id === i.ref)?.session_id).toBe(r.id);
    }
    // a block carrying more than one item links every one of them to that same row
    const multi = rows.find((r) => items(r).length > 1);
    expect(multi, "precondition: a block with two items").toBeDefined();
    for (const i of items(multi as Row)) expect(todos.find((t) => t.id === i.ref)?.session_id).toBe((multi as Row).id);
  });
});

describe("AC-2.3 frozen merged block", () => {
  it("AC-2.3 replan inside the freeze window credits items: no re-placement in full, no overlap", async () => {
    const db = setup();
    await runPlanner(USER, ctx(db));
    const block = hw(db)[0];
    expect(block, "precondition: merged block stored").toBeDefined();
    const total = items(block).reduce((s, i) => s + i.minutes, 0);
    expect(total).toBeGreaterThan(0);
    const before = sessions(db).map((s) => s.id);
    const inside = new Date(ms(block.start) - 3600000); // block starts in 1 h: frozen
    // a new unrelated to-do changes the change hash, so the second run really replans (not "skipped")
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-x", title: "Unrelated", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 30, area: "personal" });
    const r = await runPlanner(USER, ctx(db, inside));
    expect(r.status).toBe("ok");
    const after = det(db);
    expect(after.find((s) => s.id === block.id), "frozen block kept").toBeDefined();
    const taskMin = after.filter((s) => s.category === "task" && ms(s.end) > inside.getTime()).reduce((s, x) => s + mins(x), 0);
    expect(taskMin).toBe(mins(block) + (after.filter((s) => s.category === "task" && s.id !== block.id && ms(s.end) > inside.getTime()).reduce((s, x) => s + mins(x), 0)));
    // Paper (60) + Quiz prep (45) credited from the frozen block: nothing more than the remainder is placed
    const placedFor = (ref: string) => after.filter((s) => s.category === "task").flatMap(items).filter((i) => i.ref === ref).reduce((s, i) => s + i.minutes, 0);
    for (const t of todoIds(db).filter((x) => x.title !== "Unrelated")) expect(placedFor(t.id)).toBe(t.title === "Paper" ? 60 : 45);
    const tasks = sessions(db).filter((s) => s.category === "task");
    for (const a of tasks) for (const b of tasks) if (String(a.id) < String(b.id)) expect(overlap(a, b), `${a.title} vs ${b.title}`).toBe(false);
    expect(sessions(db).map((s) => s.id).filter((id) => before.includes(id)).length).toBeGreaterThan(0);
  });
});

describe("AC-2.4 migration on an old database", () => {
  function oldDb(): Db {
    const dir = mkdtempSync(join(tmpdir(), "old-mig-"));
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(MIGRATIONS_DIR)) if (f.endsWith(".sql") && !f.startsWith("planner-blocks-")) copyFileSync(join(MIGRATIONS_DIR, f), join(dir, f));
    const db = openDb(":memory:");
    migrate(db, dir);
    addUser(db, A);
    db.prepare(
      `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES('old-1',?,?,?,?,'planned',0,'deterministic','task')`,
    ).run(A, "Old task", "2026-02-03T15:00:00.000Z", "2026-02-03T16:00:00.000Z");
    return db;
  }
  const cols = (db: Db) => (db.prepare("PRAGMA table_info(planned_sessions)").all() as { name: string }[]).map((c) => c.name);

  it("AC-2.4 the new migration applies once; old rows read fine with items NULL", () => {
    const db = oldDb();
    expect(cols(db)).not.toContain("items");
    migrate(db);
    expect(cols(db)).toEqual(expect.arrayContaining(["items", "block_key"]));
    const applied = db.prepare("SELECT name FROM _migrations WHERE name LIKE 'planner-blocks-%'").all();
    expect(applied).toHaveLength(1);
    migrate(db); // second run is a no-op
    expect(db.prepare("SELECT name FROM _migrations WHERE name LIKE 'planner-blocks-%'").all()).toHaveLength(1);
    const row = db.prepare("SELECT title, items, block_key FROM planned_sessions WHERE id='old-1'").get() as Row;
    expect(row).toEqual({ title: "Old task", items: null, block_key: null });
  });
});

describe("Must-NOT: user-created and locked rows", () => {
  it("a locked user row is never overwritten or deleted, and no planner block overlaps it", async () => {
    const db = setup();
    db.prepare(
      `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES('user-lock',?,?,?,?,'planned',1,'user','task')`,
    ).run(A, "Homework time", "2026-02-02T15:00:00.000Z", "2026-02-02T17:00:00.000Z");
    await runPlanner(USER, ctx(db));
    await runPlanner(USER, ctx(db));
    const rows = sessions(db);
    const lock = rows.find((s) => s.id === "user-lock") as Row;
    expect(lock).toMatchObject({ title: "Homework time", locked: 1, source: "user", start: "2026-02-02T15:00:00.000Z", end: "2026-02-02T17:00:00.000Z" });
    expect(lock.items ?? null).toBeNull();
    expect(lock.block_key ?? null).toBeNull();
    expect(rows.filter((s) => s.source === "deterministic" && overlap(s, lock))).toEqual([]);
    expect(det(db).filter((s) => s.block_key === "homework").map((s) => s.title)).toEqual(["Homework: Paper, Quiz prep"]);
    expect(det(db).some((s) => s.block_key === "homework"), "planner still places homework blocks").toBe(true);
  });
});
