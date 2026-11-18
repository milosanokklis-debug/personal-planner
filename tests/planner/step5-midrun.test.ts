import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { addUser, seedWizardDone } from "../fixtures/judgment/week";

// Red tests: placed blocks must not overwrite user sessions created while the run is going.
const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn(), failValidate: false }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: (...a: unknown[]) => h.write(...a),
}));
vi.mock("@/lib/planner/place/validate", async (orig) => {
  const m = await orig<typeof import("@/lib/planner/place/validate")>();
  return {
    ...m,
    validate: (...a: Parameters<typeof m.validate>) => {
      const r = m.validate(...a);
      return h.failValidate ? [...r, { code: "overlap" as const, severity: "error" as const, text: "forced overlap", placed: true }] : r;
    },
  };
});

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-02T09:00:00.000Z");
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.failValidate = false;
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
  upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-p", title: "Paper", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 120, area: "school" });
  return db;
}
const ctx = (db: Db, now = NOW) => ({ runId: randomUUID(), trigger: "manual" as const, now, db });
const sessions = (db: Db) => db.prepare('SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start", id').all(A) as Row[];
const ms = (v: unknown) => Date.parse(v as string);
const det = (db: Db) => sessions(db).filter((s) => s.source === "deterministic");
const overlap = (a: Row, b: Row) => ms(a.start) < ms(b.end) && ms(b.start) < ms(a.end);
const insUser = (db: Db, start: string, end: string, extra = "") =>
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,'planned',${extra ? 1 : 0},'user','task')`,
  ).run("user-mid", A, "Mid-run user session", start, end);

/** Plan once without interference and return a placed task block. */
async function firstBlock(): Promise<Row> {
  const db = setup();
  expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
  const b = det(db).find((s) => s.category === "task");
  expect(b, "precondition: a task block is placed").toBeDefined();
  return b as Row;
}
const conflicts = (db: Db) => det(db).filter((d) => sessions(db).some((u) => u.source === "user" && overlap(d, u)));

describe("mid-run user sessions", () => {
  it("MR-1 an add overlapping a user session created mid-run is dropped", async () => {
    const b = await firstBlock();
    const db = setup();
    h.rev.mockImplementation(async () => {
      insUser(db, b.start as string, b.end as string);
      return { ok: true, data: { warnings: [], questions: [] } };
    });
    const r = await runPlanner(USER, ctx(db));
    expect(sessions(db).some((s) => s.id === "user-mid"), "user session kept").toBe(true);
    expect(conflicts(db), "no planner block overlaps the user session").toHaveLength(0);
    expect(JSON.stringify(r.summary), "summary mentions the drop").toMatch(/drop|skipp|conflict|overlap/i);
  });

  it("MR-2 the fallback (extractor failed) plan avoids user sessions created mid-run", async () => {
    h.ext.mockResolvedValue({ ok: false, error: "boom" });
    const probe = setup();
    await runPlanner(USER, ctx(probe));
    const b = det(probe).find((s) => s.category === "task") as Row;
    expect(b, "precondition: fallback run places a task block").toBeDefined();
    const db = setup();
    h.rev.mockImplementation(async () => {
      insUser(db, b.start as string, b.end as string);
      return { ok: true, data: { warnings: [], questions: [] } };
    });
    const r = await runPlanner(USER, ctx(db));
    expect(sessions(db).some((s) => s.id === "user-mid")).toBe(true);
    expect(conflicts(db)).toHaveLength(0);
    expect(JSON.stringify(r.summary)).toMatch(/drop|skipp|conflict|overlap/i);
  });

  it("MR-3 a locked user session overlapping only the tail of a block also drops the block and its trailing free block", async () => {
    const b = await firstBlock();
    const db = setup();
    const mid = new Date((ms(b.start) + ms(b.end)) / 2).toISOString();
    h.rev.mockImplementation(async () => {
      insUser(db, mid, new Date(ms(b.end) + 15 * 60000).toISOString(), "locked");
      return { ok: true, data: { warnings: [], questions: [] } };
    });
    await runPlanner(USER, ctx(db));
    expect(conflicts(db), "no deterministic row (task or free) overlaps the locked session").toHaveLength(0);
  });

  it("MR-4 a replaceable planner session changed after the snapshot is not deleted", async () => {
    const db = setup();
    const first = await runPlanner(USER, ctx(db));
    expect(first.status).toBe("ok");
    const stale = det(db).find((s) => s.category === "task") as Row;
    expect(stale, "precondition: a replaceable block exists").toBeDefined();
    // The next run plans the same block elsewhere (a task due earlier), so it would delete this one; the user edits it first.
    db.prepare("UPDATE todos SET due_at='2026-02-02T20:00:00.000Z', estimate_min=60, updated_at='2026-02-02T09:00:30.000Z' WHERE user_id=?").run(A);
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-q", title: "Quiz prep", dueAt: "2026-02-02T20:00:00.000Z", estimateMin: 60, area: "school" });
    h.rev.mockImplementation(async () => {
      db.prepare("UPDATE planned_sessions SET title='Edited by user', updated_at='2099-01-01T00:00:00.000Z' WHERE id=?").run(stale.id);
      return { ok: true, data: { warnings: [], questions: [] } };
    });
    const r2 = await runPlanner(USER, ctx(db, new Date(NOW.getTime() + 60000)));
    expect(r2.status, JSON.stringify(r2.summary)).toBe("ok");
    const quiz = db.prepare("SELECT session_id FROM todos WHERE user_id=? AND source_ref='cv-q'").get(A) as { session_id: string | null } | undefined;
    expect(det(db).some((s) => s.id !== stale.id && s.category === "task" && s.id === quiz?.session_id), "precondition: a task block other than stale covers the Quiz prep todo").toBe(true);
    const row = sessions(db).find((s) => s.id === stale.id);
    expect(row, "edited session survives").toBeDefined();
    expect(row?.title).toBe("Edited by user");
  });
});
