import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { runPlanner } from "@/lib/planner";
import { createMaintenanceTodos } from "@/lib/todos/maintenance";
import { createEmailTodos } from "@/lib/todos/email";
import { upsertSourceTodo } from "@/lib/todos/store";
import { getEvent, skipAllLikeEvent } from "@/lib/triage/actions";
import { answerQuestion, listQuestions } from "@/lib/triage/questions";
import { getTriage } from "@/lib/triage/store";
import { CANVAS_DUP_TASK, EMAILS, EMAIL_TASKS, EXTRACTION, addEmail, addEvent, addUser, seedWeek } from "../fixtures/judgment/week";

// End-to-end through the real runPlanner. The extractor/reviewer model calls and the Google writer are faked (same
// pattern as tests/planner/judgment-run.test.ts); triage, placement, validation, todos and stores are the real code.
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
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday 04:00 ET
const saved = { ...process.env };

beforeEach(() => {
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EXTRACTION });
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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
const run = (db: Db, now = NOW) => runPlanner(USER, { runId: randomUUID(), trigger: "manual" as const, now, db });
const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const sessions = (db: Db) => all(db, 'SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start", id', A);
const ms = (v: unknown) => Date.parse(v as string);
const cls = (db: Db, id: string) => getTriage(db, A, id)?.class;

describe("AC-8.1 planner judgment end to end", () => {
  it("AC-8.1 triage of the mixed week: kept events and sessions are visible, noise is hidden", async () => {
    const db = setup();
    seedWeek(db, A);
    expect((await run(db)).status).toBe("ok");
    const events = all(db, "SELECT id, title FROM events WHERE user_id=?", A);
    const kept = events.filter((e) => cls(db, e.id as string) !== "noise" && cls(db, e.id as string) !== "ask").map((e) => e.id);
    const noise = events.filter((e) => cls(db, e.id as string) === "noise").map((e) => e.id);
    expect(kept).toEqual(expect.arrayContaining(["ev-class", "ev-shift", "ev-exam", "ev-meeting", "ev-club", "ev-mine"]));
    expect(noise.sort()).toEqual(["ev-declined", "ev-dup", "ev-newsletter", "ev-ooo"]);
    const titles = sessions(db).map((s) => s.title);
    expect(titles).toContain("CS 101 Lecture");
    expect(titles.filter((t) => t === "CS 101 Lecture")).toHaveLength(1);
    for (const t of ["Faculty mixer", "Sam OOO", "Newsletter launch party (invite)"]) expect(titles).not.toContain(t);
    expect(sessions(db).every((s) => s.source === "deterministic")).toBe(true);
  });

  it("AC-8.1 uncertain item becomes a question; the answer applies a rule on rerun and re-places only its day", async () => {
    const db = setup();
    seedWeek(db, A);
    h.ext.mockResolvedValue({
      ok: true,
      data: { ...EXTRACTION, questions: [{ kind: "event", ref_type: "event", ref_id: "ev-office", prompt: "Do you need Office hours?" }] },
    });
    await run(db);
    expect(cls(db, "ev-office")).toBe("ask");
    const q = listQuestions(db, A, "open").find((x) => x.ref_id === "ev-office");
    expect(q, "ask event raised a question").toBeDefined();
    const before = sessions(db);
    expect(before.some((s) => s.title === "Office hours")).toBe(true);
    db.prepare("UPDATE questions SET affected_dates=? WHERE id=?").run(JSON.stringify(["2026-02-05"]), q!.id);
    // what POST /api/questions/[id] does for skip_all on an event
    expect(answerQuestion(db, A, q!.id, "skip_all")).toBeDefined();
    skipAllLikeEvent(db, A, getEvent(db, A, "ev-office")!);
    expect(cls(db, "ev-office")).toBe("noise");
    const r = await run(db); // same clock: the freeze window is unchanged, so only the triage change can move sessions
    expect(r.status).toBe("ok");
    const after = sessions(db);
    expect(after.some((s) => s.title === "Office hours")).toBe(false);
    const dayStart = ms("2026-02-05T05:00:00Z");
    const dayEnd = ms("2026-02-06T05:00:00Z");
    const outside = (x: Row) => ms(x.end) <= dayStart || ms(x.start) >= dayEnd;
    const keep = (rows: Row[]) => rows.filter(outside).map((x) => `${x.id}|${x.start}|${x.end}`).sort();
    expect(keep(after)).toEqual(keep(before));
  });

  it("AC-8.1 email fixture produces the expected to-dos with Gmail links, without duplicates", () => {
    const db = setup();
    seedWeek(db, A);
    const acc = `acc-${A}`;
    for (const e of EMAILS) addEmail(db, A, acc, e);
    const essay = addEvent(db, A, { key: "essay2", title: "ENGL 201 Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: essay, title: "ENGL 201 Essay 2", dueAt: "2026-02-06T23:59:00Z" });
    expect(createEmailTodos(db, A, [...EMAIL_TASKS, CANVAS_DUP_TASK])).toHaveLength(6);
    const todos = all(db, "SELECT * FROM todos WHERE user_id=? AND source='email'", A);
    expect(todos.map((t) => t.source_ref).sort()).toEqual(["em-appt", "em-fee", "em-form", "em-prof", "em-reply", "em-schol"]);
    for (const t of todos) expect(t.link_url).toBe(`https://mail.google.com/mail/u/0/#inbox/${t.source_ref}`);
    expect(createEmailTodos(db, A, EMAIL_TASKS)).toHaveLength(0);
    expect(all(db, "SELECT 1 FROM todos WHERE user_id=? AND title LIKE '%Essay 2%'", A)).toHaveLength(1);
  });

  it("AC-8.1 maintenance to-dos are rate-limited to 3 per ISO week and resume the next week", () => {
    const db = setup();
    seedWeek(db, A);
    const acc = `acc-${A}`;
    for (let i = 0; i < 7; i++) {
      addEmail(db, A, acc, { key: `old${i}`, sender: i < 4 ? "deals@shop.test" : "newsletter@digest.test", subject: "Big sale", snippet: "unsubscribe here", received: `2025-12-0${1 + i}T00:00:00Z` });
    }
    const count = () => all(db, "SELECT 1 FROM todos WHERE user_id=? AND source='maintenance'", A).length;
    expect(createMaintenanceTodos(db, A, "2026-02-02T09:00:00.000Z")).toHaveLength(3);
    expect(createMaintenanceTodos(db, A, "2026-02-04T09:00:00.000Z")).toHaveLength(0);
    expect(count()).toBe(3);
    createMaintenanceTodos(db, A, "2026-02-09T09:00:00.000Z");
    expect(count()).toBeGreaterThanOrEqual(3);
    expect(all(db, "SELECT DISTINCT source_ref FROM todos WHERE user_id=? AND source='maintenance'", A).length).toBe(count());
  });

  it("AC-8.1 the profile influences triage: with a barista job the shift is essential, without it the event is a question", async () => {
    const run1 = async (job: string | null) => {
      const db = setup();
      seedWeek(db, A);
      if (job) setProfile(db, A, { job });
      h.ext.mockResolvedValue({ ok: false, error: "no model" }); // rule-based fallback uses the profile
      await run(db);
      return db;
    };
    const without = await run1(null);
    expect(cls(without, "ev-shift")).toBe("ask");
    expect(listQuestions(without, A, "open").some((q) => q.ref_id === "ev-shift")).toBe(true);
    const withJob = await run1("barista at Bean Co");
    expect(cls(withJob, "ev-shift")).toBe("essential");
    expect(sessions(withJob).some((s) => s.title === "Bean Co shift")).toBe(true);
  });
});
