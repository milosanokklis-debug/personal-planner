import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate, openDb } from "@/lib/db";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { addPriority, deletePriority, listPriorities, updatePriority } from "@/lib/memory/priorities";
import { DEFAULT_PROFILE, getProfile, setProfile } from "@/lib/memory/profile";
import { addRule, contentHash, getTriage, listRules, markAnswered, normalizeTitle, upsertTriage } from "@/lib/triage/store";
import { answerQuestion, countOpenQuestions, createQuestion, listQuestions } from "@/lib/triage/questions";
import { logTask, upsertSourceTodo } from "@/lib/todos/store";

type Db = ReturnType<typeof openDb>;
const A = "u-a";
const B = "u-b";
const MIG = "judgment-0001-judgment.sql";

function fresh(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const id of [A, B]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(id, `sub-${id}`, `${id}@x.test`, id, null, "2026-01-01T00:00:00.000Z", "2026-01-01T00:00:00.000Z");
  }
  return db;
}
const cols = (db: Db, t: string) => (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);
const indexes = (db: Db) => db.prepare("SELECT name, sql FROM sqlite_master WHERE type='index'").all() as { name: string; sql: string | null }[];
const EV = { title: "Calc", start: "2026-02-02T10:00:00Z", end: "2026-02-02T11:00:00Z", location: "Hall", status: "confirmed", calendarId: "c1", organizerResponse: "accepted" };

describe("AC-1.1 migration", () => {
  it("AC-1.1 file exists and sorts after core/auth/goals and before planner/sync", () => {
    const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));
    expect(files).toContain(MIG);
    const sorted = [...files].sort();
    const i = sorted.indexOf(MIG);
    for (const f of ["core-0001-init.sql", "auth-0001-drop-2fa.sql", "goals-0001-streak-unique.sql"]) expect(sorted.indexOf(f)).toBeLessThan(i);
    for (const f of ["planner-0001-init.sql", "sync-0001-sync.sql"]) expect(i).toBeLessThan(sorted.indexOf(f));
  });
  it("AC-1.1 references only core-0001 tables", () => {
    expect(existsSync(join(MIGRATIONS_DIR, MIG))).toBe(true);
    const sql = readFileSync(join(MIGRATIONS_DIR, MIG), "utf8");
    const refs = [...sql.matchAll(/REFERENCES\s+(\w+)/gi)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    const core = readFileSync(join(MIGRATIONS_DIR, "core-0001-init.sql"), "utf8");
    for (const r of refs) expect(core).toMatch(new RegExp(`CREATE TABLE ${r}\\b`));
  });
  it("AC-1.1 creates the D3 tables and columns", () => {
    const db = fresh();
    expect(cols(db, "event_triage")).toEqual(expect.arrayContaining(["user_id", "event_id", "class", "reason", "confidence", "content_hash", "answered", "kept", "updated_at"]));
    expect(cols(db, "questions")).toEqual(expect.arrayContaining(["id", "user_id", "kind", "ref_type", "ref_id", "prompt", "options", "status", "answer", "answer_text", "affected_dates", "created_at", "answered_at"]));
    expect(cols(db, "triage_rules")).toEqual(expect.arrayContaining(["id", "user_id", "calendar_id", "title_norm", "sender", "class", "origin", "created_at"]));
    expect(cols(db, "user_profile")).toEqual(expect.arrayContaining(["user_id", "data", "updated_at"]));
    expect(cols(db, "priorities")).toEqual(expect.arrayContaining(["id", "user_id", "name", "area", "weight", "rank", "notes"]));
    expect(cols(db, "task_log")).toEqual(expect.arrayContaining(["id", "user_id", "todo_id", "kind", "estimate_min", "actual_min", "created_at"]));
    expect(cols(db, "todos")).toEqual(expect.arrayContaining(["source", "source_ref", "due_at", "estimate_min", "area"]));
    expect(cols(db, "planned_sessions")).toEqual(expect.arrayContaining(["category", "todo_id"]));
  });
  it("AC-1.1 creates the unique todo source index and memories(user_id,status) index", () => {
    const idx = indexes(fresh());
    expect(idx.some((i) => /UNIQUE/i.test(i.sql ?? "") && /todos/.test(i.sql ?? "") && /source_ref IS NOT NULL/i.test(i.sql ?? ""))).toBe(true);
    expect(idx.some((i) => /memories/.test(i.sql ?? "") && /user_id/.test(i.sql ?? "") && /status/.test(i.sql ?? ""))).toBe(true);
  });
});

describe("AC-1.1 constraints", () => {
  const ok = (fn: () => unknown) => { try { fn(); return true; } catch { return false; } };
  const NOW = "2026-01-01T00:00:00.000Z";
  function withEvent() {
    const db = fresh();
    db.prepare("INSERT INTO events(id,user_id,source,external_id,\"start\",\"end\") VALUES('e1',?,'google','x1',?,?)").run(A, NOW, NOW);
    return db;
  }
  const tri = (db: Db, cls: string, uid = A) =>
    ok(() => db.prepare("INSERT INTO event_triage(user_id,event_id,class,content_hash,updated_at) VALUES(?,'e1',?,'h',?)").run(uid, cls, NOW));
  const qs = (db: Db, id: string, kind: string, status: string, ref = "r1") =>
    ok(() => db.prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,status,created_at) VALUES(?,?,?,'event',?,'p',?,?)").run(id, A, kind, ref, status, NOW));
  it("AC-1.1 event_triage.class CHECK rejects bad values and accepts good ones", () => {
    expect(tri(withEvent(), "essential")).toBe(true);
    expect(tri(withEvent(), "bogus")).toBe(false);
  });
  it("AC-1.1 event_triage UNIQUE(user_id,event_id) rejects a duplicate", () => {
    const db = withEvent();
    expect(tri(db, "essential")).toBe(true);
    expect(tri(db, "noise")).toBe(false);
  });
  it("AC-1.1 questions.kind and questions.status CHECKs", () => {
    const db = fresh();
    expect(qs(db, "q1", "event", "open")).toBe(true);
    expect(qs(db, "q2", "bogus", "open", "r2")).toBe(false);
    expect(qs(db, "q3", "event", "bogus", "r3")).toBe(false);
  });
  it("AC-1.1 unique open-question index rejects a duplicate open row but not an answered one", () => {
    const db = fresh();
    expect(qs(db, "q1", "event", "open")).toBe(true);
    expect(qs(db, "q2", "event", "open")).toBe(false);
    expect(qs(db, "q3", "event", "answered")).toBe(true);
  });
  it("AC-1.1 triage_rules.origin CHECK", () => {
    const db = fresh();
    const rule = (id: string, origin: string) =>
      ok(() => db.prepare("INSERT INTO triage_rules(id,user_id,class,origin,created_at) VALUES(?,?,'noise',?,?)").run(id, A, origin, NOW));
    expect(rule("r1", "answer")).toBe(true);
    expect(rule("r2", "bogus")).toBe(false);
  });
  it("AC-1.1 todos.source defaults to manual", () => {
    const db = fresh();
    db.prepare("INSERT INTO todos(id,user_id,title) VALUES('t1',?,'x')").run(A);
    let src: unknown = null;
    try { src = (db.prepare("SELECT source FROM todos WHERE id='t1'").get() as { source: unknown }).source; } catch { /* column missing */ }
    expect(src).toBe("manual");
  });
});

describe("AC-1.2 triage store", () => {
  it("AC-1.2 contentHash is non-empty and stable for equal input", () => {
    expect(contentHash(EV)).toBeTruthy();
    expect(contentHash(EV)).toBe(contentHash({ ...EV }));
  });
  it("AC-1.2 contentHash differs when start time changes", () => {
    expect(contentHash({ ...EV, start: "2026-02-02T10:30:00Z" })).not.toBe(contentHash(EV));
  });
  it.each([
    ["title", { title: "Other" }], ["end", { end: "2026-02-02T12:00:00Z" }], ["location", { location: "Lab" }],
    ["status", { status: "cancelled" }], ["calendar", { calendarId: "c2" }], ["organizer response", { organizerResponse: "declined" }],
  ])("AC-1.2 contentHash covers %s", (_n, patch) => {
    expect(contentHash({ ...EV, ...patch })).not.toBe(contentHash(EV));
  });
  it("AC-1.2 normalizeTitle lowercases, trims and collapses whitespace", () => {
    expect(normalizeTitle("  Weekly   SYNC ")).toBe("weekly sync");
  });
  it("AC-1.2 answered stays 1 and class unchanged after unchanged re-upsert", () => {
    const db = fresh();
    const h = contentHash(EV);
    upsertTriage(db, A, { eventId: "e1", class: "ask", confidence: 0.3, contentHash: h });
    markAnswered(db, A, "e1", "essential");
    upsertTriage(db, A, { eventId: "e1", class: "noise", contentHash: h });
    expect(getTriage(db, A, "e1")).toMatchObject({ answered: 1, class: "essential", content_hash: h });
  });
  it("AC-1.2 changed hash re-triages the event", () => {
    const db = fresh();
    upsertTriage(db, A, { eventId: "e1", class: "essential", contentHash: "h1" });
    upsertTriage(db, A, { eventId: "e1", class: "ask", contentHash: "h2" });
    expect(getTriage(db, A, "e1")).toMatchObject({ content_hash: "h2", class: "ask" });
  });
  it("AC-1.2 triage rows and rules are per user", () => {
    const db = fresh();
    upsertTriage(db, A, { eventId: "e1", class: "essential", contentHash: "h" });
    expect(getTriage(db, A, "e1")).toBeDefined();
    expect(getTriage(db, B, "e1")).toBeUndefined();
    addRule(db, A, { calendarId: "c1", titleNorm: "weekly sync", class: "noise", origin: "answer" });
    expect(listRules(db, A)).toHaveLength(1);
    expect(listRules(db, B)).toHaveLength(0);
  });
});

describe("AC-1.3 questions", () => {
  const Q = { kind: "event" as const, refType: "event", refId: "e1", prompt: "Is this required?" };
  it("AC-1.3 duplicate open question for the same (kind, ref) yields one", () => {
    const db = fresh();
    createQuestion(db, A, Q);
    createQuestion(db, A, Q);
    expect(listQuestions(db, A)).toHaveLength(1);
  });
  it("AC-1.3 answering sets status, answer and answered_at", () => {
    const db = fresh();
    const q = createQuestion(db, A, Q);
    expect(q).toBeDefined();
    const a = answerQuestion(db, A, q?.id ?? "", "required");
    expect(a).toMatchObject({ status: "answered", answer: "required" });
    expect(a?.answered_at).toBeTruthy();
  });
  it("AC-1.3 answering one of two open questions drops the open count and stores answer_text", () => {
    const db = fresh();
    const q1 = createQuestion(db, A, Q);
    createQuestion(db, A, { ...Q, refId: "e2" });
    expect(countOpenQuestions(db, A)).toBe(2);
    const a = answerQuestion(db, A, q1?.id ?? "", "other", "because");
    expect(a?.answer_text).toBe("because");
    expect(countOpenQuestions(db, A)).toBe(1);
  });
  it("AC-1.3 another user cannot answer a question", () => {
    const db = fresh();
    const q = createQuestion(db, A, Q);
    expect(q).toBeDefined();
    expect(answerQuestion(db, B, q?.id ?? "", "required")).toBeUndefined();
    expect(countOpenQuestions(db, A)).toBe(1);
    expect(listQuestions(db, A, "open")).toHaveLength(1);
  });
  it("AC-1.3 same ref with a different kind is a separate open question; same kind dedupes", () => {
    const db = fresh();
    createQuestion(db, A, Q);
    createQuestion(db, A, { ...Q, kind: "commitment" });
    expect(listQuestions(db, A)).toHaveLength(2);
    createQuestion(db, A, { ...Q, kind: "commitment" });
    expect(listQuestions(db, A)).toHaveLength(2);
  });
  it("AC-1.3 a new question may open after the old one is answered", () => {
    const db = fresh();
    const q = createQuestion(db, A, Q);
    answerQuestion(db, A, q?.id ?? "", "skip");
    createQuestion(db, A, Q);
    expect(listQuestions(db, A)).toHaveLength(2);
  });
  it("AC-1.3 open count is per user", () => {
    const db = fresh();
    createQuestion(db, A, Q);
    createQuestion(db, A, { ...Q, refId: "e2" });
    createQuestion(db, B, Q);
    expect(countOpenQuestions(db, A)).toBe(2);
    expect(countOpenQuestions(db, B)).toBe(1);
  });
});

describe("AC-1.4 source todos", () => {
  const T = { source: "email" as const, sourceRef: "m1", title: "Reply to prof" };
  const count = (db: Db) => (db.prepare("SELECT count(*) n FROM todos").get() as { n: number }).n;
  it("AC-1.4 same (user, source, source_ref) upserted twice yields one row", () => {
    const db = fresh();
    const id1 = upsertSourceTodo(db, A, T);
    const id2 = upsertSourceTodo(db, A, { ...T, title: "Reply to prof (edited)" });
    expect(id1).toBeDefined();
    expect(count(db)).toBe(1);
    expect(id2).toBe(id1);
  });
  it("AC-1.4 null source_ref never dedupes", () => {
    const db = fresh();
    upsertSourceTodo(db, A, { source: "manual", sourceRef: null, title: "a" });
    upsertSourceTodo(db, A, { source: "manual", sourceRef: null, title: "a" });
    expect(count(db)).toBe(2);
  });
  it("AC-1.4 same ref for another user or source is a separate row", () => {
    const db = fresh();
    upsertSourceTodo(db, A, T);
    upsertSourceTodo(db, B, T);
    upsertSourceTodo(db, A, { ...T, source: "canvas" });
    expect(count(db)).toBe(3);
  });
  it("AC-1.4 logTask writes a task_log row", () => {
    const db = fresh();
    const id = upsertSourceTodo(db, A, T);
    expect(id).toBeDefined();
    logTask(db, A, id ?? "", "email", 30, 45);
    expect(db.prepare("SELECT actual_min, estimate_min FROM task_log WHERE user_id=?").all(A)).toEqual([{ actual_min: 45, estimate_min: 30 }]);
  });
});

describe("AC-1.5 profile and priorities", () => {
  it("AC-1.5 getProfile with nothing stored returns D7-D9 defaults", () => {
    const b = parseBoundaries({});
    expect(getProfile(fresh(), A)).toMatchObject({
      sleep: { start: b.sleepStart, end: b.sleepEnd, minHours: 7 },
      routines: {
        breakfast: { start: "07:00", end: "09:30", minMin: 15 },
        lunch: { start: "11:30", end: "14:00", minMin: 30 },
        dinner: { start: "17:30", end: "20:30", minMin: 30 },
        shower: { start: "06:30", end: "09:30", minMin: 15 },
        workout: { start: "06:00", end: "21:00", minMin: 45 },
      },
      freeFloorMin: 60,
      bestHours: { start: "09:00", end: "12:00" },
    });
    expect(DEFAULT_PROFILE).toMatchObject({ freeFloorMin: 60 });
  });
  it("AC-1.5 default profile has D9 weekly project minimum 120 and D7 travel buffer 15", () => {
    expect(getProfile(fresh(), A)).toMatchObject({ projectWeeklyMinMin: 120, travelBufferMin: 15 });
  });
  it("AC-1.5 rejected setProfile leaves the stored profile unchanged", () => {
    const db = fresh();
    setProfile(db, A, { freeFloorMin: 90 });
    expect(() => setProfile(db, A, { freeFloorMin: -1, bestHours: { start: "9am", end: "12:00" } })).toThrow();
    expect(getProfile(db, A)).toMatchObject({ freeFloorMin: 90, bestHours: { start: "09:00", end: "12:00" } });
  });
  it("AC-1.5 addPriority rejects weight outside 1-5", () => {
    const db = fresh();
    expect(() => addPriority(db, A, { name: "x", area: "a", weight: 0, rank: 1 })).toThrow();
    expect(() => addPriority(db, A, { name: "y", area: "a", weight: 6, rank: 2 })).toThrow();
    expect(addPriority(db, A, { name: "z", area: "a", weight: 5, rank: 3 })?.weight).toBe(5);
  });
  it("AC-1.5 setProfile persists, merges and is per user", () => {
    const db = fresh();
    setProfile(db, A, { freeFloorMin: 90 });
    expect(getProfile(db, A)).toMatchObject({ freeFloorMin: 90, sleep: { minHours: 7 } });
    expect(getProfile(db, B)).toMatchObject({ freeFloorMin: 60 });
  });
  it("AC-1.5 setProfile rejects bad HH:MM and negative floor", () => {
    const db = fresh();
    expect(() => setProfile(db, A, { bestHours: { start: "9am", end: "12:00" } })).toThrow();
    expect(() => setProfile(db, A, { sleep: { start: "25:00", end: "07:00", minHours: 7 } })).toThrow();
    expect(() => setProfile(db, A, { freeFloorMin: -1 })).toThrow();
  });
  it("AC-1.5 priorities list in rank order", () => {
    const db = fresh();
    addPriority(db, A, { name: "Gym", area: "health", weight: 1, rank: 2 });
    addPriority(db, A, { name: "Exams", area: "school", weight: 5, rank: 3 });
    addPriority(db, A, { name: "Social", area: "social", weight: 2, rank: 1 });
    expect(listPriorities(db, A).map((p) => p.name)).toEqual(["Social", "Gym", "Exams"]);
  });
  it("AC-1.5 priorities are scoped per user for list, update and delete", () => {
    const db = fresh();
    const p = addPriority(db, A, { name: "Exams", area: "school", weight: 5, rank: 1 });
    expect(p).toBeDefined();
    const id = p?.id ?? "";
    expect(listPriorities(db, B)).toEqual([]);
    expect(updatePriority(db, B, id, { weight: 1 })).toBeUndefined();
    expect(deletePriority(db, B, id)).toBe(false);
    expect(updatePriority(db, A, id, { weight: 4 })?.weight).toBe(4);
    expect(deletePriority(db, A, id)).toBe(true);
    expect(listPriorities(db, A)).toEqual([]);
  });
});
