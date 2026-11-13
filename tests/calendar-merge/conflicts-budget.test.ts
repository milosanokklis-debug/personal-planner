import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

// Resilience of the AI conflict resolver: timeout, per-run budget, kill switch after a failure, failure inside hideConflictingEvents.
const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn(), judge: vi.fn(), failClear: false, timeouts: [] as unknown[] }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
  // Like the real one: the judgment gives up (ok:false) once timeoutMs has passed.
  runJudgment: async (name: string, context: unknown, schema: unknown, parse: (v: unknown) => unknown, timeoutMs = 240000) => {
    h.timeouts.push(timeoutMs);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<{ ok: false; error: string }>((res) => { timer = setTimeout(() => res({ ok: false, error: "timed out" }), timeoutMs); });
    const run = (async () => {
      try { return { ok: true as const, data: parse(await h.judge(name, context, schema)) }; } catch (e) { return { ok: false as const, error: String(e) }; }
    })();
    try { return await Promise.race([run, timeout]); } finally { clearTimeout(timer); }
  },
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: (...a: unknown[]) => h.write(...a) }));
vi.mock("@/lib/planner/notes", async (orig) => {
  const m = await orig<typeof import("@/lib/planner/notes")>();
  return { ...m, clearStaleNotes: (db: never, u: string, kind: "overflow" | "conflict", keep: Set<string>) => {
    if (h.failClear && kind === "conflict") throw new Error("boom");
    return m.clearStaleNotes(db, u, kind, keep);
  } };
});

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const A = "u-a";
const USER = { id: A, email: "a@x.test" };
const NOW = new Date("2026-02-02T09:00:00.000Z");
const EMPTY: Extraction = { events: [], tasks: [], questions: [], profile_suggestions: [] };
const saved = { ...process.env };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(NOW);
  process.env.PLANNER_CLAUDE_BIN = "/nonexistent/claude";
  h.failClear = false;
  h.timeouts.length = 0;
  h.ext.mockReset().mockResolvedValue({ ok: true, data: EMPTY });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
  h.write.mockReset().mockResolvedValue({ errors: [] });
  h.judge.mockReset();
});
afterEach(() => { vi.useRealTimers(); process.env = { ...saved }; });

const all = (db: Db, sql: string, ...a: unknown[]) => db.prepare(sql).all(...a) as Row[];
const safe = (db: Db, sql: string, ...a: unknown[]): Row[] => { try { return all(db, sql, ...a); } catch { return []; } };
const conflictNotes = (db: Db) => safe(db, "SELECT * FROM plan_notes WHERE user_id=? AND kind='conflict'", A);
const decisions = (db: Db) => safe(db, "SELECT * FROM conflict_decisions WHERE user_id=?", A);
const questions = (db: Db) => all(db, "SELECT * FROM questions WHERE user_id=?", A);
const ctx = (db: Db) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  addAccount(db, A);
  return db;
}
/** `n` independent overlapping pairs on different days; earlier-created event of each pair is the rule's keeper. */
function pairs(db: Db, n: number) {
  const out: { a: string; b: string }[] = [];
  for (let i = 0; i < n; i++) {
    const day = String(3 + i).padStart(2, "0");
    const a = addEvent(db, A, { key: `a${i}`, title: `Alpha ${i}`, start: `2026-02-${day}T15:00:00Z`, end: `2026-02-${day}T17:00:00Z`, cal: "cal-main" });
    const b = addEvent(db, A, { key: `b${i}`, title: `Beta ${i}`, start: `2026-02-${day}T16:00:00Z`, end: `2026-02-${day}T17:00:00Z`, cal: "cal-work" });
    db.prepare("UPDATE events SET created_at='2026-01-01T00:00:00.000Z' WHERE id=?").run(a);
    db.prepare("UPDATE events SET created_at='2026-01-02T00:00:00.000Z' WHERE id=?").run(b);
    for (const id of [a, b]) upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `h-${id}` });
    out.push({ a, b });
  }
  return out;
}
const pickA = (_n: string, context: unknown) => {
  const ids: string[] = [];
  const walk = (v: unknown) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k === "id" && typeof x === "string") ids.push(x); else walk(x); } };
  walk(context);
  return { choice: ids[0], reason: "pick first" };
};
const planWritten = () => expect(h.write, "plan was written").toHaveBeenCalled();
const hiddenNotes = (db: Db) => conflictNotes(db).filter((n) => String(n.note).startsWith("Hidden from planning"));

describe("calendar merge: conflict resolver resilience", () => {
  it("AC-3.7 a model that never answers is cut off at 25s: rule decides, plan written, no question", async () => {
    const db = setup();
    const [p] = pairs(db, 1);
    h.judge.mockImplementation(() => new Promise(() => {}));
    const run = runPlanner(USER, ctx(db));
    await vi.advanceTimersByTimeAsync(25000);
    expect((await run).status).toBe("ok");
    expect(h.timeouts[0], "judgment asked with a 25s timeout").toBe(25000);
    expect(hiddenNotes(db).map((n) => n.ref), "rule hides the later-created event").toEqual([`event:${p?.b}`]);
    expect(decisions(db)).toHaveLength(0);
    expect(questions(db)).toHaveLength(0);
    planWritten();
  }, 30000);

  it("AC-3.8 at most 3 model calls per run: the 4th conflict is decided by the rule", async () => {
    const db = setup();
    const ps = pairs(db, 4);
    h.judge.mockImplementation(pickA);
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalledTimes(3);
    expect(decisions(db)).toHaveLength(3);
    expect(hiddenNotes(db), "every conflict is resolved").toHaveLength(4);
    expect(hiddenNotes(db).map((n) => n.ref), "4th pair: rule hides the later-created event").toContain(`event:${ps[3]?.b}`);
    expect(questions(db)).toHaveLength(0);
    planWritten();
  }, 30000);

  it("AC-3.9 after the first failure the model is off for the rest of the run", async () => {
    const db = setup();
    const ps = pairs(db, 3);
    h.judge.mockImplementation(() => { throw new Error("model down"); });
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalledTimes(1);
    expect(hiddenNotes(db).map((n) => n.ref).sort()).toEqual(ps.map((p) => `event:${p.b}`).sort());
    expect(decisions(db)).toHaveLength(0);
    expect(questions(db)).toHaveLength(0);
    planWritten();
  }, 30000);

  it("AC-3.10 hideConflictingEvents failing midway leaves no conflict note, no decision, nothing hidden; plan still written", async () => {
    const db = setup();
    pairs(db, 2);
    h.judge.mockImplementation(pickA);
    h.failClear = true; // throws after both pairs were resolved and noted
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalled();
    expect(hiddenNotes(db), "no hidden note from the failed run").toHaveLength(0);
    expect(decisions(db), "no decision from the failed run").toHaveLength(0);
    expect(questions(db)).toHaveLength(0);
    planWritten();
  }, 30000);
});
