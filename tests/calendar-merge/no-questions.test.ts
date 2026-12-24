import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { MIGRATIONS_DIR, migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { applyExtraction, fallbackClassify } from "@/lib/triage";
import { getEvent, setEventClass } from "@/lib/triage/actions";
import { listNotes, upsertNote } from "@/lib/planner/notes";
import { addRule, getTriage, upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents, seedWizardDone } from "../fixtures/judgment/week";
import { setProfile } from "@/lib/memory/profile";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";

// Calendar merge, no questions: the planner and triage decide by rule and leave a plan note instead of asking.
// Extractor, reviewer and Google writer are fakes (no model, no network); placement and validation are real.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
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
const NOW = new Date("2026-02-02T09:00:00.000Z");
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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  storeDefaultRoutines(db, A);
  setProfile(db, A, { freeFloorMin: 0 }); // overflow here is about slots: the free-time floor would cap the packed evenings
  return db;
}
const ctx = (db: Db) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const questions = (db: Db) => all(db, "SELECT * FROM questions WHERE user_id=?", A);
/** Queried by SQL so a missing table is an assertion failure (empty list), not a crash. */
const notes = (db: Db): Row[] => { try { return all(db, "SELECT * FROM plan_notes WHERE user_id=?", A); } catch { return []; } };
const noteFor = (db: Db, ref: string) => notes(db).find((n) => n.ref === ref);

describe("calendar merge: no questions", () => {
  it("AC-2.1 overfull week, deadline at risk and a colliding soft commitment: no question rows, a note per affected ref", async () => {
    const db = setup();
    addAccount(db, A);
    addEvent(db, A, { key: "soft", title: "Club social", start: "2026-02-04T15:30:00Z", end: "2026-02-04T16:30:00Z" });
    db.prepare("UPDATE events SET updated_at='2026-02-01T00:00:00.000Z' WHERE user_id=?").run(A);
    upsertTriage(db, A, { eventId: "ev-soft", class: "optional", contentHash: "h2" });
    db.prepare("UPDATE event_triage SET kept=1 WHERE user_id=? AND event_id='ev-soft'").run(A);
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-risk", title: "Huge", dueAt: "2026-02-03T12:00:00.000Z", estimateMin: 900, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(questions(db)).toHaveLength(0);
    const risk = String(noteFor(db, `todo:${todo}`)?.note ?? "");
    expect(risk, "note for the at-risk deadline").not.toBe("");
    expect(risk).toMatch(/deadline|at risk/i);
    expect(noteFor(db, "event:ev-soft"), "note for the soft commitment").toBeTruthy();
    const placed = all(db, "SELECT 1 FROM planned_sessions WHERE user_id=? AND title='Club social'", A).length > 0;
    const soft = String(noteFor(db, "event:ev-soft")?.note ?? "");
    expect(soft).toMatch(/dropp|kept/i);
    if (/dropp/i.test(soft)) expect(placed, "dropped note means not on the plan").toBe(false);
    else expect(placed, "kept note means on the plan").toBe(true);
  }, 20000);

  it("AC-2.2 low-confidence or email-sourced essential event: class essential, no question, note says assumed fixed", () => {
    const db = setup();
    addAccount(db, A);
    const low = addEvent(db, A, { key: "low", title: "Project sync", start: "2026-02-04T17:00:00Z" });
    const mail = addEvent(db, A, { key: "mail", title: "Dentist (from email)", start: "2026-02-11T15:00:00Z", source: "email" });
    const out: Extraction = {
      ...EMPTY,
      events: [
        { event_id: low, class: "essential", reason: "maybe a meeting", confidence: 0.5 },
        { event_id: mail, class: "essential", reason: "email says 10:00 appointment", confidence: 0.9 },
      ],
    };
    applyExtraction(db, A, out, loadEvents(db, A), NOW);
    for (const id of [low, mail]) {
      const t = db.prepare("SELECT class FROM event_triage WHERE user_id=? AND event_id=?").get(A, id) as { class: string } | undefined;
      expect(t?.class, id).toBe("essential");
      expect(String(noteFor(db, `event:${id}`)?.note ?? ""), id).toMatch(/^Assumed fixed: .+/);
    }
    expect(questions(db)).toHaveLength(0);
  });

  it("AC-2.3 extractor and reviewer returning questions: planner runs and creates no question row", async () => {
    const db = setup();
    addAccount(db, A);
    const id = addEvent(db, A, { key: "x", title: "Something", start: "2026-02-04T17:00:00Z" });
    const q = { kind: "other", ref_type: "event", ref_id: id, prompt: "Is this fixed?" };
    h.ext.mockResolvedValue({ ok: true, data: { ...EMPTY, questions: [q] } });
    h.rev.mockResolvedValue({ ok: true, data: { warnings: [], questions: [q] } });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(questions(db)).toHaveLength(0);
    applyExtraction(db, A, { ...EMPTY, questions: [q] }, loadEvents(db, A), NOW);
    expect(questions(db)).toHaveLength(0);
  }, 20000);

  it("AC-2.4 migration closes open questions, turns ask into essential, and applies once", () => {
    const dir = mkdtempSync(join(tmpdir(), "mig-"));
    try {
      cpSync(MIGRATIONS_DIR, dir, { recursive: true });
      for (const f of readdirSync(dir)) if (f.startsWith("calendar-merge-")) rmSync(join(dir, f));
      const db = openDb(":memory:");
      migrate(db, dir);
      addUser(db, A);
      const q = db.prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES(?,?,?,?,?,?)");
      q.run("q1", A, "event", "event", "e1", "Please confirm: x?");
      q.run("q2", A, "overflow", "task", "t1", "Fit?");
      db.prepare("INSERT INTO event_triage(user_id,event_id,class,content_hash) VALUES(?,?,?,?)").run(A, "e1", "ask", "h");
      migrate(db); // real dir, includes calendar-merge-0001-notes.sql
      expect(all(db, "SELECT * FROM questions WHERE status='open'")).toHaveLength(0);
      expect(all(db, "SELECT * FROM event_triage WHERE class='ask'")).toHaveLength(0);
      expect(all(db, "SELECT * FROM event_triage WHERE event_id='e1' AND class='essential'")).toHaveLength(1);
      // Applies once: later data survives another migrate.
      q.run("q3", A, "other", "event", "e2", "Later?");
      migrate(db);
      expect(all(db, "SELECT * FROM questions WHERE id='q3' AND status='open'")).toHaveLength(1);
      expect(all(db, "SELECT name FROM _migrations WHERE name LIKE 'calendar-merge-0001%'")).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("AC-2.5 createQuestion( appears in src only at its definition", () => {
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(d)) {
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n)) {
          readFileSync(p, "utf8").split("\n").forEach((l, i) => { if (/\bcreateQuestion\b/.test(l)) hits.push(`${p}:${i + 1}: ${l.trim()}`); });
        }
      }
    };
    walk(join(process.cwd(), "src"));
    expect(hits.filter((x) => !/export function createQuestion\(/.test(x))).toEqual([]);
    const files = new Set(hits.map((x) => x.split(":")[0].replace(/\\/g, "/")));
    expect([...files].filter((f) => !f.endsWith("src/lib/triage/questions.ts"))).toEqual([]);
  });

  it("AC-2.6 scheduling spec no longer promises asking or a confirm inbox", () => {
    const spec = readFileSync(join(process.cwd(), "docs/scheduling-spec.md"), "utf8");
    expect(spec).not.toMatch(/after asking you/i);
    expect(spec).not.toMatch(/confirm this/i);
  });

  it("AC-2.10 agent and work QA docs say the planner never asks and promise no question screen or chat", () => {
    for (const f of ["docs/agent.md", "docs/qa/work-qa.md"]) {
      const doc = readFileSync(join(process.cwd(), f), "utf8");
      expect(doc, f).not.toMatch(/show as question cards/i);
      expect(doc, f).not.toMatch(/answerable only in the assistant chat/i);
      expect(doc, f).toContain("never asks");
      expect(doc, f).toContain("calendar-merge.md");
    }
  });
});

// Calendar merge follow-ups: series inheritance, soft commitments kept unless needed, stale overflow notes.
const assumed = (db: Db) => listNotes(db, A).filter((n) => /^Assumed fixed/.test(n.note));
const addSoft = (db: Db, key: string, start: string, end: string) => {
  const id = addEvent(db, A, { key, title: `Soft ${key}`, start, end });
  db.prepare("UPDATE events SET updated_at='2026-02-01T00:00:00.000Z' WHERE id=?").run(id);
  upsertTriage(db, A, { eventId: id, class: "optional", contentHash: `h-${key}` });
  db.prepare("UPDATE event_triage SET kept=1 WHERE user_id=? AND event_id=?").run(A, id);
  return id;
};
const addFixed = (db: Db, key: string, start: string, end: string) => {
  const id = addEvent(db, A, { key, title: `Fix ${key}`, start, end });
  upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `f-${key}` });
  return id;
};
/** Mon-Sun 7am-7:30pm ET fixed commitments (rest of each day is routines/sleep and a short evening gap): routines and projects must be cut. */
const packWeek = (db: Db) => {
  for (const d of ["02", "03", "04", "05", "06", "07", "08"]) addFixed(db, `f${d}`, `2026-02-${d}T12:00:00Z`, `2026-02-${String(Number(d) + 1).padStart(2, "0")}T00:30:00Z`);
};
/** Compares epoch ms, so "03:45:00Z" and "03:45:00.000Z" are the same instant; touching sessions do not overlap. */
const sessionsOverlapping = (db: Db, s: string, e: string) => {
  const from = Date.parse(s);
  const to = Date.parse(e);
  return all(db, `SELECT title, "start", "end" FROM planned_sessions WHERE user_id=? AND status!='skipped'`, A)
    .filter((r) => Date.parse(String(r.start)) < to && Date.parse(String(r.end)) > from)
    .map((r) => ({ title: r.title }));
};
const droppedNotes = (db: Db) => listNotes(db, A).filter((n) => /^Dropped/.test(n.note)).map((n) => n.ref);

describe("calendar merge: follow-ups", () => {
  const seriesSetup = () => {
    const db = setup();
    addAccount(db, A);
    const first = addEvent(db, A, { key: "a", title: "Stats Lab", start: "2026-02-04T19:00:00Z" });
    setEventClass(db, A, getEvent(db, A, first)!, "noise");
    const fresh = addEvent(db, A, { key: "n", title: "Stats Lab", start: "2026-02-11T19:00:00Z" });
    return { db, fresh };
  };

  it("AC-2.7a doubtful extraction of a new instance of a decided series inherits the decision: same class, answered, no assumed-fixed note, no question", () => {
    const { db, fresh } = seriesSetup();
    const out: Extraction = { ...EMPTY, events: [{ event_id: fresh, class: "essential", reason: "maybe a lab", confidence: 0.1 }] };
    applyExtraction(db, A, out, loadEvents(db, A), NOW);
    expect(getTriage(db, A, fresh)?.class).toBe("noise");
    expect(getTriage(db, A, fresh)?.answered).toBeTruthy();
    expect(assumed(db).map((n) => n.ref)).toEqual([]);
    expect(questions(db)).toHaveLength(0);
  });

  it("AC-2.7b fallback classification of a new instance of a decided series inherits the decision too", () => {
    const { db, fresh } = seriesSetup();
    fallbackClassify(db, A, loadEvents(db, A), NOW);
    expect(getTriage(db, A, fresh)?.class).toBe("noise");
    expect(getTriage(db, A, fresh)?.answered).toBeTruthy();
    expect(assumed(db).map((n) => n.ref)).toEqual([]);
    expect(questions(db)).toHaveLength(0);
  });

  it("AC-2.8a overfull week where cutting routine/project time is enough: a placed soft commitment is kept", async () => {
    const db = setup();
    addAccount(db, A);
    db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
    packWeek(db);
    const soft = addSoft(db, "s1", "2026-02-04T02:45:00Z", "2026-02-04T03:45:00Z");
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db), "no deadline at risk, so nothing is dropped").not.toContain(`event:${soft}`);
    expect(noteFor(db, `event:${soft}`)?.note ?? "").not.toMatch(/^Dropped/);
    expect(sessionsOverlapping(db, "2026-02-04T02:45:00Z", "2026-02-04T03:45:00Z"), "nothing planned over the kept commitment").toEqual([]);
  }, 30000);

  it("AC-2.8b deadline still at risk: only the fewest soft commitments needed are dropped, latest-starting first", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    // 340 min fits only if one of the two 60 min soft commitments is left off the plan (measured with the same slots as fixed events).
    const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 340, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db)).toEqual([`event:${s2}`]);
    expect(String(noteFor(db, `event:${s2}`)?.note)).toMatch(/^Dropped: /);
    expect(noteFor(db, `event:${s1}`)?.note ?? "").not.toMatch(/^Dropped/);
  }, 30000);

  it("AC-2.8c a soft commitment that cannot be placed (collides with a fixed one) is still dropped with a note", async () => {
    const db = setup();
    addAccount(db, A);
    addFixed(db, "fx", "2026-02-04T15:00:00Z", "2026-02-04T17:00:00Z");
    const soft = addSoft(db, "s1", "2026-02-04T15:30:00Z", "2026-02-04T16:30:00Z");
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(String(noteFor(db, `event:${soft}`)?.note)).toMatch(/^Dropped: /);
  }, 30000);

  it("AC-2.9 stale overflow notes are removed on the next run when the week is no longer overfull; assumed-fixed notes survive", async () => {
    const db = setup();
    addAccount(db, A);
    const keep = addFixed(db, "keep", "2026-02-04T15:00:00Z", "2026-02-04T16:00:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Small", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 30, area: "school" });
    upsertNote(db, A, "event:ev-gone", "Dropped: the week is full, so this optional commitment is left off the plan.", "overflow");
    upsertNote(db, A, `todo:${todo}`, "Deadline at risk: may not fit before 2026-02-06.", "overflow");
    upsertNote(db, A, "goal:g-gone", "Deadline at risk: may not fit before 2026-02-06.", "overflow");
    upsertNote(db, A, `event:${keep}`, "Assumed fixed: unclear whether this is fixed");
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(listNotes(db, A).map((n) => n.ref)).toEqual([`event:${keep}`]);
    expect(String(noteFor(db, `event:${keep}`)?.note)).toMatch(/^Assumed fixed/);
  }, 30000);

  it("AC-2.8d an earlier helpful soft drop is made even when a later soft commitment (after the deadline) would not help", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    const late = addSoft(db, "s3", "2026-02-07T00:45:00Z", "2026-02-07T01:45:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 340, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db)).toEqual([`event:${s2}`]);
    expect(noteFor(db, `todo:${todo}`), "deadline no longer at risk").toBeUndefined();
    expect(noteFor(db, `event:${s1}`)?.note ?? "").not.toMatch(/^Dropped/);
    expect(noteFor(db, `event:${late}`)?.note ?? "").not.toMatch(/^Dropped/);
  }, 30000);

  it("AC-2.8e a soft commitment whose drop cannot save any deadline is kept, with a Kept note", async () => {
    const db = setup();
    addAccount(db, A);
    const s1 = addSoft(db, "s1", "2026-02-04T15:30:00Z", "2026-02-04T16:30:00Z");
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv-risk", title: "Huge", dueAt: "2026-02-03T12:00:00.000Z", estimateMin: 900, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db)).toEqual([]);
    expect(String(noteFor(db, `event:${s1}`)?.note)).toMatch(/^Kept: .*dropping this commitment would not help/);
  }, 30000);

  it("AC-2.8f a latest-starting soft commitment whose drop frees only night time is kept; an earlier helpful one is still dropped", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    addFixed(db, "fx", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    // 02:00-03:00 ET (inside the night bound): dropping it frees nothing usable, and it starts before the deadline.
    const night = addSoft(db, "s2", "2026-02-05T07:00:00Z", "2026-02-05T08:00:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 380, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db)).toEqual([`event:${s1}`]);
    expect(noteFor(db, `todo:${todo}`), "deadline no longer at risk").toBeUndefined();
    expect(noteFor(db, `event:${night}`)?.note ?? "").not.toMatch(/^Dropped/);
  }, 30000);

  it("AC-2.8g a deadline that needs two soft drops: both are dropped with Dropped notes, the deadline is no longer at risk, no Kept note on them", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T02:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 470, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db).sort()).toEqual([`event:${s1}`, `event:${s2}`].sort());
    for (const s of [s1, s2]) {
      expect(String(noteFor(db, `event:${s}`)?.note)).toMatch(/^Dropped: /);
      expect(String(noteFor(db, `event:${s}`)?.note)).not.toMatch(/^Kept/);
    }
    expect(noteFor(db, `todo:${todo}`), "deadline no longer at risk").toBeUndefined();
  }, 30000);

  it("AC-2.8h three soft candidates, two needed: the latest-starting two are dropped, the unneeded earliest one is not", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    const s1 = addSoft(db, "s1", "2026-02-03T00:45:00Z", "2026-02-03T01:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    const s3 = addSoft(db, "s3", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 380, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db).sort()).toEqual([`event:${s2}`, `event:${s3}`].sort());
    expect(noteFor(db, `todo:${todo}`), "deadline no longer at risk").toBeUndefined();
    expect(noteFor(db, `event:${s1}`)?.note ?? "").not.toMatch(/^Dropped/);
  }, 30000);

  it("AC-2.8i prune: a late small soft drop that the earlier large one makes unnecessary is put back", async () => {
    const db = setup();
    addAccount(db, A);
    packWeek(db);
    // B starts earlier and frees 2h alone; A starts latest and frees only 30 min, not enough alone.
    const b = addSoft(db, "sb", "2026-02-04T00:45:00Z", "2026-02-04T02:45:00Z");
    const a = addSoft(db, "sa", "2026-02-05T00:45:00Z", "2026-02-05T01:15:00Z");
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 380, area: "school" });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(droppedNotes(db)).toEqual([`event:${b}`]);
    expect(String(noteFor(db, `event:${b}`)?.note)).toMatch(/^Dropped: /);
    expect(noteFor(db, `event:${a}`)?.note ?? "").not.toMatch(/^Dropped/);
    expect(noteFor(db, `todo:${todo}`), "deadline no longer at risk").toBeUndefined();
  }, 30000);

  it("AC-2.9b a partial replan (opts.days) keeps existing overflow notes", async () => {
    const db = setup();
    addAccount(db, A);
    const todo = upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Small", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 30, area: "school" });
    upsertNote(db, A, "event:ev-gone", "Dropped: the week is full, so this optional commitment is left off the plan.", "overflow");
    upsertNote(db, A, `todo:${todo}`, "Deadline at risk: may not fit before 2026-02-06.", "overflow");
    expect((await runPlanner(USER, ctx(db), { days: ["2026-02-03"] })).status).toBe("ok");
    expect(listNotes(db, A).map((n) => n.ref).sort()).toEqual(["event:ev-gone", `todo:${todo}`]);
  }, 30000);

  it("AC-6.2c an explicit triage rule wins over a series member's answer", () => {
    const db = setup();
    addAccount(db, A);
    const first = addEvent(db, A, { key: "a", title: "Stats Lab", start: "2026-02-04T19:00:00Z" });
    setEventClass(db, A, getEvent(db, A, first)!, "noise");
    const fresh = addEvent(db, A, { key: "n", title: "Stats Lab", start: "2026-02-11T19:00:00Z" });
    addRule(db, A, { titleNorm: "Stats Lab", class: "essential", origin: "user" } as never);
    fallbackClassify(db, A, loadEvents(db, A), NOW);
    expect(getTriage(db, A, fresh)?.class).toBe("essential");
  });
  it("AC-6.2d fallback: a cancelled instance of an answered series is noise (confident rule), not the series class, and leaves no Assumed note", () => {
    const db = setup();
    addAccount(db, A);
    const first = addEvent(db, A, { key: "a", title: "Book club", start: "2026-02-04T19:00:00Z" });
    setEventClass(db, A, getEvent(db, A, first)!, "essential");
    const gone = addEvent(db, A, { key: "c", title: "Book club", start: "2026-02-11T19:00:00Z", raw: { status: "cancelled" } });
    fallbackClassify(db, A, loadEvents(db, A), NOW);
    expect(getTriage(db, A, gone)?.class).toBe("noise");
    expect(noteFor(db, `event:${gone}`)).toBeUndefined();
  });

  it("AC-6.2e fallback: a declined instance of an answered series is noise, not the series class, and leaves no Assumed note", () => {
    const db = setup();
    addAccount(db, A);
    const first = addEvent(db, A, { key: "a", title: "Book club", start: "2026-02-04T19:00:00Z" });
    setEventClass(db, A, getEvent(db, A, first)!, "essential");
    const no = addEvent(db, A, { key: "d", title: "Book club", start: "2026-02-11T19:00:00Z", raw: { status: "confirmed", attendees: [{ self: true, responseStatus: "declined" }] } });
    fallbackClassify(db, A, loadEvents(db, A), NOW);
    expect(getTriage(db, A, no)?.class).toBe("noise");
    expect(noteFor(db, `event:${no}`)).toBeUndefined();
  });

  it("AC-6.2f fallback: an unclear instance (no confident rule) of an answered series still inherits the series class, with no Assumed note", () => {
    const db = setup();
    addAccount(db, A);
    const first = addEvent(db, A, { key: "a", title: "Book club", start: "2026-02-04T19:00:00Z" });
    setEventClass(db, A, getEvent(db, A, first)!, "noise");
    const fresh = addEvent(db, A, { key: "n", title: "Book club", start: "2026-02-11T19:00:00Z" });
    fallbackClassify(db, A, loadEvents(db, A), NOW);
    expect(getTriage(db, A, fresh)?.class).toBe("noise");
    expect(getTriage(db, A, fresh)?.answered).toBeTruthy();
    expect(noteFor(db, `event:${fresh}`)).toBeUndefined();
  });
});
