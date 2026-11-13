import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Extraction } from "@/lib/agent/extractor";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";

// Calendar merge finish: F2 duplicate rule needs a title, F1 model pick must replan without validation errors. Model is a fake.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn(), write: vi.fn(), judge: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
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
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  addAccount(db, A);
  storeDefaultRoutines(db, A);
  return db;
}
const ctx = (db: Db) => ({ runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
const rows = (db: Db, sql: string, ...a: unknown[]) => { try { return db.prepare(sql).all(...a) as Record<string, unknown>[]; } catch { return []; } };

describe("finish: F2 duplicate rule requires a title", () => {
  it.each([[null], [""]])("F2 two overlapping events with title %j on two calendars are not duplicates: the overlap path runs and the model is asked", async (title) => {
    const db = setup();
    const ids = [["u1", "cal-main"], ["u2", "cal-work"]].map(([key, cal]) => {
      const id = addEvent(db, A, { key, title: "x", start: "2026-02-04T14:00:00Z", end: "2026-02-04T15:00:00Z", cal });
      db.prepare("UPDATE events SET title=? WHERE id=?").run(title, id);
      upsertTriage(db, A, { eventId: id, class: "essential", contentHash: `h-${id}` });
      return id;
    });
    h.judge.mockImplementation(() => ({ choice: `event:${ids[0]}`, reason: "x" }));
    expect((await runPlanner(USER, ctx(db))).status).toBe("ok");
    const notes = rows(db, "SELECT note FROM plan_notes WHERE user_id=? AND kind='conflict'", A);
    expect(h.judge).toHaveBeenCalledTimes(1);
    expect(notes.map((n) => String(n.note)).join("\n")).not.toMatch(/duplicate/i);
  }, 30000);
});
