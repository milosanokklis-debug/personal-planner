import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { localDate } from "@/lib/planner/slots";
import { upsertSourceTodo } from "@/lib/todos/store";
import { answerQuestion } from "@/lib/triage/questions";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

// Red tests for three defects in the planner run (D1 split-task double count, D2 re-opened overflow questions,
// D3 weekly copy surviving a blocked run). Extractor, reviewer and Google writer are fakes; placement is real.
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
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 ET
const NY = "America/New_York";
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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, NY, "{}");
  return db;
}
const ctx = (db: Db, now = NOW) => ({ runId: randomUUID(), trigger: "manual" as const, now, db });
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start", id', A);
const ms = (v: unknown) => Date.parse(v as string);
const minutes = (rows: Row[]) => rows.reduce((t, s) => t + (ms(s.end) - ms(s.start)) / 60000, 0);
const dayOf = (v: unknown) => localDate(ms(v), NY);
const insSession = (db: Db, o: Row) =>
  db.prepare(
    `INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,'planned',0,?,?)`,
  ).run(randomUUID(), A, o.title, o.start, o.end, o.source ?? "deterministic", o.category ?? "task");
const openQs = (db: Db, kind: string, ref: string) =>
  all(db, "SELECT * FROM questions WHERE user_id=? AND kind=? AND ref_id=? AND status='open'", A, kind, ref);
const anyQs = (db: Db, kind: string, ref: string) => all(db, "SELECT * FROM questions WHERE user_id=? AND kind=? AND ref_id=?", A, kind, ref);

describe("AC-D1 days-limited replan does not double-count a split task", () => {
  it("AC-D1 replanning one day keeps the task's total planned minutes within estimate x ratio", async () => {
    const db = setup();
    // 900 min, due Fri; one day holds about 10 h of it, so it spans days.
    const t = upsertSourceTodo(db, A, {
      source: "canvas", sourceRef: "cv-big", title: "Big paper", dueAt: "2026-02-06T22:00:00.000Z", estimateMin: 900, area: "school",
    });
    const r0 = await runPlanner(USER, ctx(db));
    expect(r0.status, JSON.stringify(r0.summary)).toBe("ok");
    const blocks = () => sessions(db).filter((s) => s.todo_id === t && s.category === "task");
    const first = blocks();
    const daysUsed = [...new Set(first.map((s) => dayOf(s.start)))];
    expect(minutes(first), "first run plans the whole estimate").toBe(900);
    expect(daysUsed.length, "task is split across days").toBeGreaterThan(1);
    const target = daysUsed[0];
    const otherBefore = first.filter((s) => dayOf(s.start) !== target).map((s) => `${s.id}|${s.start}|${s.end}`).sort();

    const later = new Date("2026-02-02T17:00:00.000Z"); // Monday noon: the morning blocks are past, the rest of the day is replanned
    expect((await runPlanner(USER, ctx(db, later), { days: [target] })).status).toBe("ok");
    const after = blocks();
    expect(minutes(after), "total task minutes must not grow").toBeLessThanOrEqual(900);
    expect(after.filter((s) => dayOf(s.start) !== target).map((s) => `${s.id}|${s.start}|${s.end}`).sort()).toEqual(otherBefore);
  });
});

/** A kept soft event that is placed, in a week where a huge task is at risk: placement asks whether the soft event can go. */
function overflowEvent(db: Db) {
  addAccount(db, A);
  addEvent(db, A, { key: "soft", title: "Club social", start: "2026-02-04T15:30:00Z", end: "2026-02-04T16:30:00Z" });
  db.prepare("UPDATE events SET updated_at='2026-02-01T00:00:00.000Z' WHERE user_id=?").run(A);
  upsertTriage(db, A, { eventId: "ev-soft", class: "optional", contentHash: "h2" });
  db.prepare("UPDATE event_triage SET kept=1 WHERE user_id=? AND event_id='ev-soft'").run(A);
  upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-risk", title: "Huge", dueAt: "2026-02-03T12:00:00.000Z", estimateMin: 900, area: "school" });
}
const DAY4 = ["2026-02-04"];
const softPlaced = (db: Db) => sessions(db).some((s) => s.title === "Club social" && s.category === "soft");
const answer = (db: Db, id: string, a: string) => {
  answerQuestion(db, A, id, a);
  db.prepare("UPDATE todos SET updated_at='2026-02-01T00:00:00.000Z' WHERE user_id=?").run(A);
  db.prepare("UPDATE questions SET answered_at='2026-02-02T09:30:00.000Z' WHERE id=?").run(id);
};

describe("AC-D2 answered overflow questions stay answered", () => {
  it("AC-D2 (a) an answered event overflow question is not re-opened while the item is unchanged", async () => {
    const db = setup();
    overflowEvent(db);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const q = openQs(db, "overflow", "ev-soft");
    expect(q, "the soft event overflowed and a question was opened").toHaveLength(1);
    answer(db, q[0].id as string, "Keep");
    const next = new Date(NOW.getTime() + 3600_000);
    expect((await runPlanner(USER, ctx(db, next), { days: DAY4 })).status).toBe("ok");
    expect(openQs(db, "overflow", "ev-soft")).toHaveLength(0);
    expect(anyQs(db, "overflow", "ev-soft")).toHaveLength(1);
  });

  it("AC-D2 (a) an answered task overflow question is not re-opened while the task is unchanged", async () => {
    const db = setup();
    const t = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-huge", title: "Huge", dueAt: "2026-02-03T12:00:00.000Z", estimateMin: 900, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const q = openQs(db, "overflow", t);
    expect(q, "the task is at risk and a question was opened").toHaveLength(1);
    answer(db, q[0].id as string, "Keep");
    const next = new Date(NOW.getTime() + 3600_000);
    expect((await runPlanner(USER, ctx(db, next), { days: ["2026-02-02", "2026-02-03"] })).status).toBe("ok");
    expect(openQs(db, "overflow", t)).toHaveLength(0);
    expect(anyQs(db, "overflow", t)).toHaveLength(1);
  });

  it("AC-D2 (b) 'Skip' on an event overflow question drops that soft event from the next run", async () => {
    const db = setup();
    overflowEvent(db);
    await runPlanner(USER, ctx(db));
    expect(softPlaced(db), "precondition: soft event is placed before the answer").toBe(true);
    const q = openQs(db, "overflow", "ev-soft");
    expect(q).toHaveLength(1);
    answer(db, q[0].id as string, "Skip");
    const next = new Date(NOW.getTime() + 3600_000);
    expect((await runPlanner(USER, ctx(db, next), { days: DAY4 })).status).toBe("ok");
    expect(softPlaced(db)).toBe(false);
    expect(openQs(db, "overflow", "ev-soft")).toHaveLength(0);
  });

  it("AC-D2 (b) 'Keep' on an event overflow question keeps the soft event placed and asks nothing", async () => {
    const db = setup();
    overflowEvent(db);
    await runPlanner(USER, ctx(db));
    const q = openQs(db, "overflow", "ev-soft");
    expect(q).toHaveLength(1);
    answer(db, q[0].id as string, "Keep");
    const next = new Date(NOW.getTime() + 3600_000);
    await runPlanner(USER, ctx(db, next), { days: DAY4 });
    expect(softPlaced(db)).toBe(true);
    expect(openQs(db, "overflow", "ev-soft")).toHaveLength(0);
  });

  it("AC-D2 (c) the event changed after the answer: the question may open again", async () => {
    const db = setup();
    overflowEvent(db);
    await runPlanner(USER, ctx(db));
    const q = openQs(db, "overflow", "ev-soft");
    expect(q).toHaveLength(1);
    answer(db, q[0].id as string, "Keep");
    await runPlanner(USER, ctx(db, new Date(NOW.getTime() + 1800_000)), { days: DAY4 });
    expect(openQs(db, "overflow", "ev-soft"), "unchanged: stays answered").toHaveLength(0);
    db.prepare("UPDATE events SET updated_at='2026-02-03T00:00:00.000Z', \"end\"='2026-02-04T16:45:00Z' WHERE id='ev-soft'").run();
    const next = new Date(NOW.getTime() + 3600_000);
    await runPlanner(USER, ctx(db, next), { days: DAY4 });
    expect(openQs(db, "overflow", "ev-soft"), "changed item is asked about again").toHaveLength(1);
  });

  it("AC-D2 (c) the task changed after the answer: the question may open again", async () => {
    const db = setup();
    const t = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-huge", title: "Huge", dueAt: "2026-02-03T12:00:00.000Z", estimateMin: 900, area: "school" });
    await runPlanner(USER, ctx(db));
    const q = openQs(db, "overflow", t);
    expect(q).toHaveLength(1);
    answer(db, q[0].id as string, "Keep");
    await runPlanner(USER, ctx(db, new Date(NOW.getTime() + 1800_000)), { days: ["2026-02-02", "2026-02-03"] });
    expect(openQs(db, "overflow", t), "unchanged: stays answered").toHaveLength(0);
    db.prepare("UPDATE todos SET estimate_min=1000, updated_at='2026-02-03T00:00:00.000Z' WHERE id=?").run(t);
    const next = new Date(NOW.getTime() + 3600_000);
    await runPlanner(USER, ctx(db, next), { days: ["2026-02-02", "2026-02-03"] });
    expect(openQs(db, "overflow", t), "changed task is asked about again").toHaveLength(1);
  });
});

describe("AC-D3 a blocked run rolls back the weekly copy", () => {
  it("AC-D3 validation error leaves no copy and no last_weekly_week; the retry copies exactly once", async () => {
    const db = setup();
    insSession(db, { title: "Recurring lecture", start: "2026-01-28T16:00:00.000Z", end: "2026-01-28T17:00:00.000Z", category: "fixed" });
    const copies = () => sessions(db).filter((s) => s.title === "Recurring lecture" && ms(s.start) === ms("2026-02-04T16:00:00Z"));
    const week = () => (db.prepare("SELECT last_weekly_week FROM planner_state WHERE user_id=?").get(A) as { last_weekly_week: string | null } | undefined)?.last_weekly_week ?? null;
    expect(week()).toBeNull();

    h.failValidate = true;
    const blocked = await runPlanner(USER, ctx(db)); // Monday: the weekly copy is due
    expect(blocked.status).toBe("error");
    expect(copies(), "no copied session survives a blocked run").toHaveLength(0);
    expect(sessions(db).filter((s) => ms(s.start) >= ms("2026-02-02T05:00:00Z"))).toHaveLength(0);
    expect(week(), "last_weekly_week unchanged").toBeNull();

    h.failValidate = false;
    const retry = await runPlanner(USER, ctx(db, new Date(NOW.getTime() + 60_000)));
    expect(retry.status).toBe("ok");
    expect(copies(), "copied exactly once").toHaveLength(1);
    expect(week()).toBe("2026-02-02");
  });
});
