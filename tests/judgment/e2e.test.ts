import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { runPlanner } from "@/lib/planner";
import { upsertSourceTodo } from "@/lib/todos/store";
import { getEvent, skipAllLikeEvent } from "@/lib/triage/actions";
import { answerQuestion, listQuestions } from "@/lib/triage/questions";
import { getTriage } from "@/lib/triage/store";
import { CANVAS_DUP_TASK, EMAILS, EMAIL_TASKS, EXTRACTION, addEmail, addEvent, addUser, seedWeek } from "../fixtures/judgment/week";
import { useFakeCli } from "../fixtures/judgment/fake-run";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

// End-to-end through the real runPlanner and the real extractor/reviewer runners, talking to the fake CLI
// (tests/fixtures/planner/fake-claude.mjs, per-agent fixtures). Only the Google writer is mocked.
const h = vi.hoisted(() => ({ write: vi.fn() }));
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
/** V1: fixed/soft events are planner inputs, never stored sessions; planned work must not overlap them. */
function expectFixedInput(db: Db, evId: string, title: string) {
  const ev = all(db, 'SELECT "start", "end" FROM events WHERE id=?', evId)[0]!;
  expect(sessions(db).some((s) => s.title === title), `${title} is not stored`).toBe(false);
  const overlapping = sessions(db).filter((s) => s.category === "task" || s.category === "project" || s.category === "routine").filter((s) => ms(s.start) < ms(ev.end) && ms(s.end) > ms(ev.start));
  expect(overlapping, `work placed around ${title}`).toEqual([]);
}
const cls = (db: Db, id: string) => getTriage(db, A, id)?.class;

describe("AC-8.1 planner judgment end to end", () => {
  it("AC-8.1 triage of the mixed week: kept events and sessions are visible, noise is hidden", async () => {
    useFakeCli(EXTRACTION);
    const db = setup();
    seedWeek(db, A);
    expect((await run(db)).status).toBe("ok");
    const events = all(db, "SELECT id, title FROM events WHERE user_id=?", A);
    const kept = events.filter((e) => cls(db, e.id as string) !== "noise" && cls(db, e.id as string) !== "ask").map((e) => e.id);
    const noise = events.filter((e) => cls(db, e.id as string) === "noise").map((e) => e.id);
    expect(kept).toEqual(expect.arrayContaining(["ev-class", "ev-shift", "ev-exam", "ev-meeting", "ev-club", "ev-mine"]));
    expect(noise.sort()).toEqual(["ev-declined", "ev-dup", "ev-newsletter", "ev-ooo"]);
    const titles = sessions(db).map((s) => s.title);
    expectFixedInput(db, "ev-class", "CS 101 Lecture");
    for (const t of ["Faculty mixer", "Sam OOO", "Newsletter launch party (invite)"]) expect(titles).not.toContain(t);
    expect(sessions(db).every((s) => s.source === "deterministic")).toBe(true);
  });

  it("AC-8.1 uncertain item becomes a question; the answer applies a rule on rerun and re-places only its day", async () => {
    useFakeCli({ ...EXTRACTION, questions: [{ kind: "event", ref_type: "event", ref_id: "ev-office", prompt: "Do you need Office hours?" }] });
    const db = setup();
    seedWeek(db, A);
    await run(db);
    expect(cls(db, "ev-office")).toBe("ask");
    const q = listQuestions(db, A, "open").find((x) => x.ref_id === "ev-office");
    expect(q, "ask event raised a question").toBeDefined();
    const before = sessions(db);
    expectFixedInput(db, "ev-office", "Office hours");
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

  it("AC-8.1 email fixture: the run itself produces the expected to-dos with Gmail links, without duplicates", async () => {
    useFakeCli({ ...EXTRACTION, tasks: [...EMAIL_TASKS, CANVAS_DUP_TASK] });
    const db = setup();
    seedWeek(db, A);
    const acc = `acc-${A}`;
    for (const e of EMAILS) addEmail(db, A, acc, e);
    const essay = addEvent(db, A, { key: "essay2", title: "ENGL 201 Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: essay, title: "ENGL 201 Essay 2", dueAt: "2026-02-06T23:59:00Z" });
    expect((await run(db)).status).toBe("ok");
    const todos = all(db, "SELECT * FROM todos WHERE user_id=? AND source='email'", A);
    expect(todos.map((t) => t.source_ref).sort()).toEqual(["em-appt", "em-fee", "em-form", "em-prof", "em-reply", "em-schol"]);
    for (const t of todos) expect(t.link_url).toBe(`https://mail.google.com/mail/u/0/#inbox/${t.source_ref}`);
    addEvent(db, A, { key: "bump", title: "Extra", start: "2026-02-04T21:00:00Z" });
    await run(db, new Date("2026-02-02T10:00:00.000Z"));
    expect(all(db, "SELECT 1 FROM todos WHERE user_id=? AND source='email'", A)).toHaveLength(6);
    expect(all(db, "SELECT 1 FROM todos WHERE user_id=? AND title LIKE '%Essay 2%'", A)).toHaveLength(1);
  });

  it("AC-8.1 maintenance to-dos from the run are rate-limited to 3 per ISO week and resume the next week", async () => {
    useFakeCli({ ...EXTRACTION });
    const db = setup();
    seedWeek(db, A);
    const acc = `acc-${A}`;
    for (let i = 0; i < 7; i++) {
      addEmail(db, A, acc, { key: `old${i}`, sender: i < 4 ? "deals@shop.test" : "newsletter@digest.test", subject: "Big sale", snippet: "unsubscribe here", received: `2025-12-0${1 + i}T00:00:00Z` });
    }
    const count = () => all(db, "SELECT 1 FROM todos WHERE user_id=? AND source='maintenance'", A).length;
    await run(db, new Date("2026-02-02T09:00:00.000Z"));
    expect(count()).toBe(3);
    addEvent(db, A, { key: "bump", title: "Extra", start: "2026-02-04T21:00:00Z" });
    await run(db, new Date("2026-02-04T09:00:00.000Z"));
    expect(count()).toBe(3);
    await run(db, new Date("2026-02-09T09:00:00.000Z"));
    expect(count()).toBeGreaterThanOrEqual(3);
    expect(all(db, "SELECT DISTINCT source_ref FROM todos WHERE user_id=? AND source='maintenance'", A).length).toBe(count());
  });

  it("AC-8.1 the profile influences triage: with a barista job the shift is essential, without it the event is a question", async () => {
    useFakeCli(EXTRACTION);
    process.env.FAKE_CLAUDE_MODE = "exit-nonzero"; // the extractor "fails"; the rule-based fallback uses the profile
    const run1 = async (job: string | null) => {
      const db = setup();
      seedWeek(db, A);
      if (job) setProfile(db, A, { job });
      await run(db);
      return db;
    };
    const without = await run1(null);
    expect(cls(without, "ev-shift")).toBe("ask");
    expect(listQuestions(without, A, "open").some((q) => q.ref_id === "ev-shift")).toBe(true);
    const withJob = await run1("barista at Bean Co");
    expect(cls(withJob, "ev-shift")).toBe("essential");
    expectFixedInput(withJob, "ev-shift", "Bean Co shift");
  });
});
