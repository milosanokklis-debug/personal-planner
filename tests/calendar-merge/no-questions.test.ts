import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { MIGRATIONS_DIR, migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { applyExtraction } from "@/lib/triage";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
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
});
