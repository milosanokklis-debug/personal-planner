// @vitest-environment jsdom
// RED tests for full-schedule fixes (a)..(e). Option/param names assumed: applyQuestionAnswer(..., text, {saveMemory}),
// createQuestion(db, userId, q, now?) returning undefined when stale.
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test";

import { createHash, randomUUID } from "node:crypto";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyActions } from "@/lib/agent/assistant/actions";
import { getDb, migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { runForUser } from "@/lib/scheduler/run";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { createQuestion, isStaleQuestion } from "@/lib/triage/questions";

const h = vi.hoisted(() => ({ token: undefined as string | undefined, cli: true, rev: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && h.token ? { name: n, value: h.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`NEXT_REDIRECT:${to}`); } }));
vi.mock("@/lib/agent/cli", async (orig) => ({ ...(await orig<object>()), cliAvailable: () => h.cli }));
vi.mock("@/lib/agent/reviewer", () => ({ runReviewer: (...a: unknown[]) => h.rev(...a) }));
vi.mock("@/lib/agent/extractor", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/extractor")>()),
  runExtractor: async () => ({ ok: true, data: { events: [], tasks: [], questions: [], profile_suggestions: [] } }),
}));

const U = "u1";
const NOW = new Date("2026-11-12T15:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();
const HOUR = 3_600_000;
const mems = () => getDb().prepare("SELECT content FROM memories WHERE user_id=?").all(U) as { content: string }[];
const addQ = (id: string, ref = id) =>
  getDb().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES(?,?,'other','todo',?,'Keep it?')").run(id, U, ref);

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["memories", "questions", "todos", "events", "planned_sessions", "agent_runs", "auth_sessions", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run("s1", U, createHash("sha256").update("tok").digest("hex"), iso(Date.now() + 864e5), iso(Date.now()));
  h.token = "tok";
  h.cli = true;
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
});
afterEach(() => {
  cleanup();
  delete process.env.ANTHROPIC_API_KEY;
  vi.useRealTimers();
});

describe("(a) model-originated answers do not save memory", () => {
  it("FS-a1 applyQuestionAnswer with saveMemory:false saves no preference memory", () => {
    addQ("q1");
    const q = { ref_type: "todo", ref_id: "q1" };
    const done = (applyQuestionAnswer as unknown as (...a: unknown[]) => unknown)(getDb(), U, q, "q1", "optional", "I hate mornings", { saveMemory: false });
    expect(done).toBeTruthy();
    expect(mems()).toHaveLength(0);
  });

  it("FS-a2 assistant answer_question action with text saves no memory but records answer_text", () => {
    addQ("q2");
    const r = applyActions(getDb(), U, [{ type: "answer_question", id: "q2", answer: "optional", text: "I hate mornings" }]);
    expect(r.applied).toHaveLength(1);
    expect(mems()).toHaveLength(0);
    expect((getDb().prepare("SELECT answer_text t FROM questions WHERE id='q2'").get() as { t: string }).t).toBe("I hate mornings");
  });

  it("FS-a3 default applyQuestionAnswer (UI path) still saves text as a preference memory", () => {
    addQ("q3");
    applyQuestionAnswer(getDb(), U, { ref_type: "todo", ref_id: "q3" }, "q3", "optional", "I hate mornings");
    expect(mems().map((m) => m.content)).toEqual(["I hate mornings"]);
  });
});

describe("(b) /questions with assistant disabled", () => {
  it("FS-b1 shows the off explanation and still lists open questions with answer buttons", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    h.cli = false;
    addQ("qb");
    const { default: Page } = await import("@/app/(app)/questions/page");
    render(await Page());
    expect(screen.getAllByText(/Assistant chat is off/).length).toBeGreaterThan(0);
    expect(screen.getByText("Keep it?")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /required/i }).length).toBeGreaterThan(0);
    expect(screen.queryByLabelText("Message")).toBeNull();
  });
});

describe("(c) stale questions are never created", () => {
  const evt = (id: string, start: number, end: number) =>
    getDb().prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",raw) VALUES(?,?,?,?,?,?,?,?)`)
      .run(id, U, "google", id, "Past thing", iso(start), iso(end), "{}");

  it("FS-c1 createQuestion on an ended event returns undefined and inserts nothing", () => {
    evt("ev-past", NOW.getTime() - 3 * HOUR, NOW.getTime() - 2 * HOUR);
    const q = createQuestion(getDb(), U, { kind: "event", refType: "event", refId: "ev-past", prompt: "?" }, NOW.getTime() as never);
    expect(q).toBeUndefined();
    expect(getDb().prepare("SELECT COUNT(*) n FROM questions").get()).toEqual({ n: 0 });
  });

  it("FS-c2 createQuestion with all affectedDates in the past is refused", () => {
    const q = createQuestion(getDb(), U, { kind: "other", refType: "other", refId: "x", prompt: "?", affectedDates: ["2026-11-01"] }, NOW.getTime() as never);
    expect(q).toBeUndefined();
  });

  it("FS-c3 planner reviewer question about a past event is not created", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const db = getDb();
    db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), U, "America/New_York", "{}");
    evt("ev-past", NOW.getTime() - 3 * HOUR, NOW.getTime() - 2 * HOUR);
    h.rev.mockResolvedValue({ ok: true, data: { warnings: [], questions: [{ kind: "event", ref_type: "event", ref_id: "ev-past", prompt: "About the past?" }] } });
    await runPlanner({ id: U, email: "u1@x.test" }, { runId: randomUUID(), trigger: "manual", now: NOW, db });
    expect(db.prepare("SELECT COUNT(*) n FROM questions WHERE ref_id='ev-past' AND status='open'").get()).toEqual({ n: 0 });
  });
});

describe("(d) task/todo staleness follows todo status", () => {
  const todo = (status: string) =>
    getDb().prepare("INSERT INTO todos(id,user_id,title,due_at,done_at) VALUES('T',?,?,?,?)").run(U, "Report", iso(NOW.getTime() - 2 * HOUR), status === "done" ? iso(NOW.getTime() - HOUR) : null);
  it("FS-d1 open todo with a passed due_at is not stale", () => {
    todo("open");
    expect(isStaleQuestion(getDb(), U, { refType: "todo", refId: "T" }, NOW.getTime())).toBe(false);
    expect(isStaleQuestion(getDb(), U, { refType: "task", refId: "T" }, NOW.getTime())).toBe(false);
  });
  it("FS-d2 done todo with a passed due_at is stale", () => {
    todo("done");
    expect(isStaleQuestion(getDb(), U, { refType: "todo", refId: "T" }, NOW.getTime())).toBe(true);
  });
});

describe("(e) trigger during an in-flight run queues one follow-up", () => {
  it("FS-e1 three triggers while a run is in flight yield exactly one follow-up run", async () => {
    const db = openDb(":memory:");
    migrate(db);
    db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("ue", "g-e", "e@x.test");
    const user = { id: "ue", email: "e@x.test" };
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let syncs = 0;
    const deps = {
      db,
      runSync: async () => { if (++syncs === 1) await gate; return { status: "skipped" as const }; },
      runPlanner: async () => ({ status: "skipped" as const }),
    };
    const first = runForUser(user, "manual", deps);
    await runForUser(user, "manual", deps);
    await runForUser(user, "manual", deps);
    await runForUser(user, "manual", deps);
    release();
    await first;
    await vi.waitFor(() => expect(syncs).toBe(2), { timeout: 1000 });
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    expect(syncs).toBe(2);
  });
});
