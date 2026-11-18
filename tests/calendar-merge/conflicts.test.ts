import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { applyExtraction } from "@/lib/triage";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents, seedWizardDone } from "../fixtures/judgment/week";
import { setProfile } from "@/lib/memory/profile";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";

// Calendar merge, AI conflict resolver: the model is a fake (judge); placement, validation and rules are real.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn(), judge: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
  // Same contract as the real one: the model returns a raw value, parse validates it. A throwing judge rejects.
  runJudgment: async (name: string, context: unknown, schema: unknown, parse: (v: unknown) => unknown) => {
    const v = await h.judge(name, context, schema);
    try { return { ok: true, data: parse(v) }; } catch (e) { return { ok: false, error: String(e) }; }
  },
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
const NOW = new Date("2026-02-02T09:00:00.000Z");
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EMPTY });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
  h.judge.mockReset();
});
afterEach(() => { process.env = { ...saved }; });

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  addAccount(db, A);
  storeDefaultRoutines(db, A);
  setProfile(db, A, { freeFloorMin: 0 }); // overflow here is about slots: the free-time floor would cap the packed evenings
  return db;
}
const ctx = (db: Db) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
/** SQL so a missing column/table is an assertion failure (empty list), not a crash. */
const safe = (db: Db, sql: string, ...a: unknown[]): Row[] => { try { return all(db, sql, ...a); } catch { return []; } };
const notesOf = (db: Db, ref: string, kind?: string) =>
  safe(db, "SELECT * FROM plan_notes WHERE user_id=? AND ref=?", A, ref).filter((n) => !kind || n.kind === kind);
const conflictNotes = (db: Db) => safe(db, "SELECT * FROM plan_notes WHERE user_id=? AND kind='conflict'", A);
const decisions = (db: Db) => safe(db, "SELECT * FROM conflict_decisions WHERE user_id=?", A);
const questions = (db: Db) => all(db, "SELECT * FROM questions WHERE user_id=?", A);
const droppedNotes = (db: Db) => safe(db, "SELECT ref FROM plan_notes WHERE user_id=? AND note LIKE 'Dropped%'", A).map((n) => n.ref);

/** Option ids offered to the model: ids under an `options` key, else every `id` string in the context. */
function optionIds(context: unknown): string[] {
  const out: string[] = [];
  const walk = (v: unknown, inOptions: boolean) => {
    if (Array.isArray(v)) v.forEach((x) => walk(x, inOptions));
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "id" && typeof x === "string" && inOptions) out.push(x);
        else walk(x, inOptions || k === "options");
      }
    }
  };
  walk(context, false);
  if (out.length) return out;
  const loose = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(loose);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "id" && typeof x === "string") out.push(x); else loose(x); }
  };
  loose(context);
  return out;
}
/** A judge that picks the option whose id mentions `eventId`. */
const picks = (eventId: string) => (_n: string, context: unknown) => {
  const choice = optionIds(context).find((o) => o.includes(eventId));
  return { choice: choice ?? "no-such-option", reason: "test pick" };
};

const addFixed = (db: Db, key: string, start: string, end: string, extra: Record<string, unknown> = {}) => {
  const id = addEvent(db, A, { key, title: `Fix ${key}`, start, end, cal: key.endsWith("2") ? "cal-work" : "cal-main", ...extra });
  upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `f-${key}` });
  return id;
};
const addSoft = (db: Db, key: string, start: string, end: string) => {
  const id = addEvent(db, A, { key, title: `Soft ${key}`, start, end });
  db.prepare("UPDATE events SET updated_at='2026-02-01T00:00:00.000Z' WHERE id=?").run(id);
  upsertTriage(db, A, { eventId: id, class: "optional", contentHash: `h-${key}` });
  db.prepare("UPDATE event_triage SET kept=1 WHERE user_id=? AND event_id=?").run(A, id);
  return id;
};
const packWeek = (db: Db) => {
  for (const d of ["02", "03", "04", "05", "06", "07", "08"]) {
    const id = addEvent(db, A, { key: `f${d}`, title: `Fix f${d}`, start: `2026-02-${d}T12:00:00Z`, end: `2026-02-${String(Number(d) + 1).padStart(2, "0")}T00:30:00Z` });
    upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `f-f${d}` });
  }
};
/** Two different imported fixed events on different calendars that overlap. */
const overlapPair = (db: Db) => {
  const a = addEvent(db, A, { key: "a", title: "Advising meeting", start: "2026-02-04T15:00:00Z", end: "2026-02-04T17:00:00Z", cal: "cal-main" });
  const b = addEvent(db, A, { key: "b", title: "Team standup", start: "2026-02-04T16:00:00Z", end: "2026-02-04T17:00:00Z", cal: "cal-work" });
  for (const id of [a, b]) upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `h-${id}` });
  return { a, b };
};

describe("calendar merge: AI conflict resolver", () => {
  it("AC-3.1 same title and same time on two calendars: rule keeps one, model not called, a conflict note explains", async () => {
    const db = setup();
    const a = addEvent(db, A, { key: "d1", title: "CS 101 Lecture", start: "2026-02-04T14:00:00Z", cal: "cal-main" });
    const b = addEvent(db, A, { key: "d2", title: "CS 101 Lecture", start: "2026-02-04T14:00:00Z", cal: "cal-work" });
    for (const id of [a, b]) upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `h-${id}` });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).not.toHaveBeenCalled();
    const notes = conflictNotes(db);
    expect(notes, "exactly one conflict note for the duplicate").toHaveLength(1);
    expect([`event:${a}`, `event:${b}`]).toContain(notes[0]?.ref);
    expect(String(notes[0]?.note)).toMatch(/duplicate|same/i);
    expect(questions(db)).toHaveLength(0);
    const kept = notes[0]?.ref === `event:${a}` ? b : a;
    expect(notesOf(db, `event:${kept}`, "conflict"), "the kept copy carries no conflict note").toHaveLength(0);
    expect(all(db, "SELECT id FROM events WHERE user_id=?", A).map((r) => r.id).sort(), "both event rows remain").toEqual([a, b].sort());
  }, 30000);

  it("AC-3.2 two different overlapping fixed events: model picks B, A is hidden for planning, events untouched, note on A, decision stored", async () => {
    const db = setup();
    const { a, b } = overlapPair(db);
    // Everything from Mon noon to Wed 15:00Z is busy, and so is Wed 17:00Z onward: the only free hour before the due date is A's first hour.
    for (const [k, s0, e0] of [["w1", "2026-02-02T12:00:00Z", "2026-02-04T05:00:00Z"], ["w2", "2026-02-04T05:00:00Z", "2026-02-04T15:00:00Z"]] as const) {
      const id = addEvent(db, A, { key: k, title: `Busy ${k}`, start: s0, end: e0 });
      upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `f-${k}` });
    }
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-slot", title: "Slot task", dueAt: "2026-02-04T17:00:00.000Z", estimateMin: 60, area: "school" });
    h.judge.mockImplementation(picks(b));
    const before = all(db, "SELECT * FROM events WHERE user_id=? ORDER BY id", A);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalledTimes(1);
    expect(all(db, "SELECT * FROM events WHERE user_id=? ORDER BY id", A), "events rows unchanged").toEqual(before);
    const n = notesOf(db, `event:${a}`, "conflict");
    expect(n, "conflict note on the hidden event").toHaveLength(1);
    expect(String(n[0]?.note), "note names the event it overlaps").toMatch(/Team standup|overlap/i);
    const sess = all(db, `SELECT title, "start", "end" FROM planned_sessions WHERE user_id=? AND status!='skipped'`, A);
    const hit = (s0: string, e0: string) => sess.filter((r) => Date.parse(String(r.start)) < Date.parse(e0) && Date.parse(String(r.end)) > Date.parse(s0));
    expect(hit("2026-02-04T15:00:00Z", "2026-02-04T16:00:00Z").length, "a session uses A's free slot").toBeGreaterThan(0);
    expect(hit("2026-02-04T16:00:00Z", "2026-02-04T17:00:00Z"), "nothing overlaps the kept event B").toEqual([]);
    expect(notesOf(db, `event:${b}`, "conflict"), "no conflict note on the kept event").toHaveLength(0);
    const d = decisions(db);
    expect(d, "decision stored").toHaveLength(1);
    expect(String(d[0]?.key)).toMatch(/^overlap:/);
    expect(String(d[0]?.choice)).toContain(b);
    expect(String(d[0]?.reason)).toBe("test pick");
  }, 30000);

  it("AC-3.3 stored decision is reused when source data changes: the run replans, no model call, same outcome", async () => {
    const db = setup();
    const { a, b } = overlapPair(db);
    h.judge.mockImplementation(picks(b));
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalledTimes(1);
    h.judge.mockClear();
    const d1 = decisions(db).map((r) => ({ choice: r.choice, reason: r.reason, decided_at: r.decided_at }));
    expect(d1, "decision row exists with its fields").toHaveLength(1);
    expect(d1[0]?.decided_at, "decided_at set").toBeTruthy();
    // Unrelated source change: the next run must replan, and the stored decision must be reused.
    const writesBefore = h.write.mock.calls.length;
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-unrelated", title: "Unrelated task", dueAt: "2026-02-06T17:00:00.000Z", estimateMin: 30, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.write.mock.calls.length, "the run replanned").toBeGreaterThan(writesBefore);
    expect(h.judge).not.toHaveBeenCalled();
    expect(decisions(db)).toHaveLength(1);
    expect(decisions(db).map((r) => ({ choice: r.choice, reason: r.reason, decided_at: r.decided_at })), "decision unchanged").toEqual(d1);
    expect(notesOf(db, `event:${b}`, "conflict"), "no conflict note on B").toHaveLength(0);
    expect(notesOf(db, `event:${a}`, "conflict")).toHaveLength(1);
  }, 30000);

  it.each([
    ["the model throws", () => { throw new Error("model down"); }],
    ["the model returns an id not in the list", () => ({ choice: "event:not-offered", reason: "x" })],
  ])("AC-3.4 %s: the rule decides, plan written, no question rows", async (_n, judge) => {
    const db = setup();
    const { a, b } = overlapPair(db);
    // Rule: keep the earlier-created one; the later one is hidden.
    db.prepare("UPDATE events SET created_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(a);
    db.prepare("UPDATE events SET created_at='2026-01-02T00:00:00.000Z' WHERE id=?").run(b);
    h.judge.mockImplementation(judge);
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-34", title: "Plan me", dueAt: "2026-02-06T17:00:00.000Z", estimateMin: 60, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalled();
    expect(questions(db)).toHaveLength(0);
    expect(all(db, "SELECT 1 FROM planned_sessions WHERE user_id=?", A).length, "planned_sessions rows written").toBeGreaterThan(0);
    const notes = conflictNotes(db);
    expect(notes.map((x) => x.ref), "the later-created event is hidden by rule").toEqual([`event:${b}`]);
    expect(h.write, "plan was written").toHaveBeenCalled();
  }, 30000);

  describe("overflow", () => {
    const week = () => {
      const db = setup();
      db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
      packWeek(db);
      return db;
    };

    it("AC-3.5a the model is offered soft commitments only (no goals, no fixed events) and a helpful pick is dropped", async () => {
      const db = week();
      const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T02:45:00Z");
      const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
      upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 380, area: "school" });
      h.judge.mockImplementation(picks(s1)); // the rule would drop s2 (latest); the model prefers s1 (2 h here, so it helps too)
      expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
      expect(h.judge).toHaveBeenCalled();
      const offered = h.judge.mock.calls.flatMap((c) => optionIds(c[1]));
      expect(offered.length, "options were offered").toBeGreaterThan(0);
      expect(offered.some((o) => o.includes(s1)) && offered.some((o) => o.includes(s2))).toBe(true);
      expect(offered.filter((o) => !o.includes("ev-s1") && !o.includes("ev-s2")), "only soft commitments offered").toEqual([]);
      expect(droppedNotes(db)).toEqual([`event:${s1}`]);
      expect(notesOf(db, `event:${s1}`, "overflow")).toHaveLength(1);
    }, 30000);

    it("AC-3.5b a pick that does not help falls back to the rule", async () => {
      const db = week();
      const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
      const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
      const late = addSoft(db, "s3", "2026-02-07T00:45:00Z", "2026-02-07T01:45:00Z"); // after the deadline: dropping it cannot help
      upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 340, area: "school" });
      h.judge.mockImplementation(picks(late));
      expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
      expect(h.judge).toHaveBeenCalled();
      expect(droppedNotes(db)).toEqual([`event:${s2}`]);
      expect(droppedNotes(db)).not.toContain(`event:${late}`);
      expect(droppedNotes(db)).not.toContain(`event:${s1}`);
    }, 30000);
  });

  it("AC-3.6 an event with an Assumed fixed triage note that is then hidden by a conflict keeps both notes (different kinds)", async () => {
    const db = setup();
    const { a, b } = overlapPair(db);
    db.prepare("DELETE FROM event_triage WHERE user_id=? AND event_id=?").run(A, a);
    const out: Extraction = { ...EMPTY, events: [{ event_id: a, class: "essential", reason: "maybe a meeting", confidence: 0.3 }] };
    applyExtraction(db, A, out, loadEvents(db, A), NOW);
    expect(notesOf(db, `event:${a}`).filter((n) => /^Assumed fixed/.test(String(n.note))), "triage note set up").toHaveLength(1);
    h.judge.mockImplementation(picks(b));
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const notes = notesOf(db, `event:${a}`);
    expect(notes.map((n) => n.kind).sort()).toEqual(["conflict", "triage"]);
    expect(notes.find((n) => n.kind === "triage")?.note).toMatch(/^Assumed fixed/);
  }, 30000);

  it("AC-3.6 a triage note and an overflow note on the same ref both survive a run", async () => {
    const db = setup();
    db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
    packWeek(db);
    addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 340, area: "school" });
    try {
      db.prepare("INSERT INTO plan_notes(id,user_id,ref,kind,note) VALUES(?,?,?,?,?)").run(randomUUID(), A, `event:${s2}`, "triage", "Assumed fixed: test");
    } catch { /* no kind column yet: the assertions below fail instead */ }
    h.judge.mockResolvedValue(undefined);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(notesOf(db, `event:${s2}`).map((n) => n.kind).sort()).toEqual(["overflow", "triage"]);
  }, 30000);

  it("AC-3.6 plan_notes allows the same ref with different kinds, and the same kind upserts", () => {
    const db = setup();
    const ins = (kind: string, note: string) =>
      db.prepare(
        "INSERT INTO plan_notes(id,user_id,ref,kind,note) VALUES(?,?,?,?,?) ON CONFLICT(user_id,ref,kind) DO UPDATE SET note=excluded.note",
      ).run(randomUUID(), A, "event:x", kind, note);
    expect(() => ins("triage", "t1"), "triage insert").not.toThrow();
    expect(() => ins("conflict", "c1"), "different kind on the same ref").not.toThrow();
    expect(notesOf(db, "event:x")).toHaveLength(2);
    expect(() => ins("conflict", "c2"), "same kind upserts").not.toThrow();
    const rows = notesOf(db, "event:x");
    expect(rows, "no duplicate for the same kind").toHaveLength(2);
    expect(rows.find((n) => n.kind === "conflict")?.note).toBe("c2");
  });
});
