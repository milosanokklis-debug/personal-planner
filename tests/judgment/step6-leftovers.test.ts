import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { createEmailTodos } from "@/lib/todos/email";
import { upsertSourceTodo } from "@/lib/todos/store";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, emailTask } from "../fixtures/judgment/week";

const h = vi.hoisted(() => ({ ext: vi.fn(), rev: vi.fn() }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: (...a: unknown[]) => h.ext(...a),
}));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));

const A = "u-a";
const NOW = new Date("2026-02-02T09:00:00.000Z");
type Db = ReturnType<typeof openDb>;
function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
beforeEach(() => {
  h.ext.mockReset().mockResolvedValue({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } });
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
});

describe("step 6 leftovers: untriaged events", () => {
  const frame = (db: Db) =>
    buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 7 * 86400000 });
  it("AC-6.1 an event with no event_triage row is a tentative soft item, never dropped or fixed", () => {
    const db = setup();
    const raw = addEvent(db, A, { key: "raw", title: "Untriaged thing", start: "2026-02-04T15:00:00Z" });
    const tri = addEvent(db, A, { key: "ess", title: "Triaged exam", start: "2026-02-04T18:00:00Z" });
    upsertTriage(db, A, { eventId: tri, class: "essential", contentHash: "h" });
    const f = frame(db).input;
    expect(f.soft.map((x) => x.ref)).toContain(raw);
    expect(f.fixed.map((x) => x.ref)).not.toContain(raw);
    expect(f.fixed.map((x) => x.ref)).toContain(tri);
  });
  it("AC-6.1 planning never places work over an untriaged event", async () => {
    const db = setup();
    const raw = addEvent(db, A, { key: "raw", title: "Untriaged thing", start: "2026-02-02T15:00:00Z", end: "2026-02-02T17:00:00Z" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Lab", dueAt: "2026-02-03T22:00:00Z", estimateMin: 120, area: "school" });
    const { runPlanner } = await import("@/lib/planner");
    await runPlanner({ id: A, email: "a@x.test" }, { runId: "r", trigger: "manual", now: NOW, db });
    const ev = db.prepare("SELECT start, end FROM events WHERE id=?").get(raw) as { start: string; end: string };
    const clash = db.prepare('SELECT title FROM planned_sessions WHERE user_id=? AND julianday("start") < julianday(?) AND julianday("end") > julianday(?) AND category NOT IN (\'fixed\',\'soft\')').all(A, ev.end, ev.start); // julianday: compare instants, not ISO strings
    expect(clash).toEqual([]);
  });
});

describe("step 6 leftovers: email due-date dedupe compares instants", () => {
  it("AC-6.1 an email task whose due date is the same instant in another format is a duplicate", () => {
    const db = setup();
    upsertSourceTodo(db, A, { source: "manual", sourceRef: "m-1", title: "Reading response 3", dueAt: "2026-02-09T23:59:00.000Z" });
    const ids = createEmailTodos(db, A, [emailTask("em-x", "Reading response 3", "2026-02-09T18:59:00-05:00", 1)]);
    expect(ids).toEqual([]);
    expect((db.prepare("SELECT count(*) n FROM todos WHERE user_id=?").get(A) as { n: number }).n).toBe(1);
  });
  it("AC-6.1 the same instant with or without milliseconds dedupes; a different instant still creates", () => {
    const db = setup();
    upsertSourceTodo(db, A, { source: "manual", sourceRef: "m-2", title: "Reading response 3", dueAt: "2026-02-09T23:59:00Z" });
    expect(createEmailTodos(db, A, [emailTask("em-y", "Reading response 3", "2026-02-09T23:59:00.000Z", 1)])).toEqual([]);
    expect(createEmailTodos(db, A, [emailTask("em-z", "Reading response 3", "2026-02-12T23:59:00Z", 1)])).toHaveLength(1);
  });
});

describe("step 6 leftovers: reviewer question kind", () => {
  it("AC-6.1 an unknown reviewer question kind is coerced to an allowed kind instead of failing the run", async () => {
    const db = setup();
    h.rev.mockResolvedValue({ ok: true, data: { warnings: [], questions: [{ kind: "bogus", ref_type: "task", ref_id: "t1", prompt: "Is this right?" }] } });
    const { runPlanner } = await import("@/lib/planner");
    const r = await runPlanner({ id: A, email: "a@x.test" }, { runId: "r", trigger: "manual", now: NOW, db });
    expect(r.status).not.toBe("error");
    const q = db.prepare("SELECT kind FROM questions WHERE user_id=? AND ref_id='t1'").get(A) as { kind: string } | undefined;
    expect(q).toBeDefined();
    expect(["event", "email", "estimate", "overflow", "commitment", "other"]).toContain(q!.kind);
  });
});
