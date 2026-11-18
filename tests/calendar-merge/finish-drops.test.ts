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

// Calendar merge finish F1: a model drop pick is accepted only if its replan has no validation errors; else the rule pick is used.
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
// Dropping s1 (and keeping s2) leaves a planner-owned overlap error; every other plan validates as usual.
vi.mock("@/lib/planner/place", async (orig) => {
  const m = await orig<typeof import("@/lib/planner/place")>();
  return { ...m, validate: (r: never, input: { soft: { ref: string }[] }) => {
    const v = m.validate(r, input as never);
    const refs = input.soft.map((s) => s.ref);
    const s1Gone = !refs.some((x) => x.includes("s1")), s2Kept = refs.some((x) => x.includes("s2"));
    return s1Gone && s2Kept ? [...v, { code: "overlap", severity: "error", text: "injected", placed: true }] : v;
  } };
});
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

describe("calendar merge finish: F1 overflow pick must replan without errors", () => {
  it("F1 a model drop whose replan has validation errors is rejected; the rule pick is used", async () => {
    const db = setup();
    db.prepare("INSERT INTO goals(id,user_id,kind,title,deadline,priority) VALUES(?,?,?,?,?,?)").run(randomUUID(), A, "personal", "Side project", "2026-06-01", 1);
    packWeek(db);
    const s1 = addSoft(db, "s1", "2026-02-04T00:45:00Z", "2026-02-04T01:45:00Z");
    const s2 = addSoft(db, "s2", "2026-02-05T00:45:00Z", "2026-02-05T01:45:00Z");
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Essay", dueAt: "2026-02-06T12:00:00.000Z", estimateMin: 340, area: "school" });
    h.judge.mockImplementation(picks(s1)); // helps as much as the rule (which drops s2), but its replan has an error
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    expect(h.judge).toHaveBeenCalled();
    expect(droppedNotes(db)).toEqual([`event:${s2}`]);
  }, 30000);
});
