// @vitest-environment jsdom
// RED tests for full-schedule fixes 2 (AC-FS3-1, -2, -4).
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test";

import { createHash } from "node:crypto";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyActions } from "@/lib/agent/assistant/actions";
import { getDb, migrate } from "@/lib/db";
import { createQuestion, expireStaleQuestions } from "@/lib/triage/questions";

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

beforeEach(() => {
  const db = getDb();
  migrate(db);
  for (const t of ["memories", "questions", "todos", "events", "planned_sessions", "agent_runs", "auth_sessions", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run("s1", U, createHash("sha256").update("tok").digest("hex"), new Date(Date.now() + 864e5).toISOString(), new Date().toISOString());
  h.token = "tok";
  h.cli = true;
  h.rev.mockReset().mockResolvedValue({ ok: true, data: { warnings: [], questions: [] } });
});
afterEach(() => {
  cleanup();
  delete process.env.ANTHROPIC_API_KEY;
});

describe("AC-FS3-1 plan review lists only eligible sessions", () => {
  it("AC-FS3-1 skipped, done, user-source and locked sessions are not listed", async () => {
    const t = Date.now() + 86_400_000;
    const ins = (id: string, title: string, status: string, source: string, locked: number) =>
      getDb().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,?,?)`)
        .run(id, U, title, new Date(t).toISOString(), new Date(t + 3_600_000).toISOString(), status, locked, source);
    ins("p1", "Eligible agent", "planned", "agent", 0);
    ins("p2", "Skipped one", "skipped", "agent", 0);
    ins("p3", "Done one", "done", "agent", 0);
    ins("p4", "User made", "planned", "user", 0);
    ins("p5", "Locked one", "planned", "agent", 1);
    const { default: Page } = await import("@/app/(app)/questions/page");
    render(await Page());
    expect(screen.getAllByText("Eligible agent").length).toBeGreaterThan(0);
    for (const n of ["Skipped one", "Done one", "User made", "Locked one"]) expect(screen.queryByText(n), n).toBeNull();
  });
});

describe("AC-FS3-2 open todo question is not stale despite past affectedDates", () => {
  const todo = () => getDb().prepare("INSERT INTO todos(id,user_id,title) VALUES('t1',?,'Open todo')").run(U);
  it("AC-FS3-2 expireStaleQuestions keeps it open", () => {
    todo();
    getDb().prepare(`INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt,affected_dates) VALUES('q1',?,'other','todo','t1','Keep?',?)`)
      .run(U, JSON.stringify(["2026-11-01"]));
    expect(expireStaleQuestions(getDb(), U, NOW.getTime())).toBe(0);
    expect(getDb().prepare("SELECT status FROM questions WHERE id='q1'").get()).toEqual({ status: "open" });
  });
  it("AC-FS3-2 createQuestion accepts it", () => {
    todo();
    const q = createQuestion(getDb(), U, { kind: "other", refType: "todo", refId: "t1", prompt: "Keep?", affectedDates: ["2026-11-01"] }, NOW.getTime() as never);
    expect(q).toBeDefined();
  });
});

describe("AC-FS3-4 add_task writes due_at", () => {
  it("AC-FS3-4 inserted todo has due_at set", () => {
    const due = "2026-11-20T15:00:00.000Z";
    let err: unknown;
    try { applyActions(getDb(), U, [{ type: "add_task", title: "Pay rent", due_at: due }]); } catch (e) { err = e; }
    const row = getDb().prepare("SELECT due_at FROM todos WHERE title='Pay rent' AND user_id=?").get(U) as { due_at: string | null } | undefined;
    expect(err).toBeUndefined();
    expect(row?.due_at).toBeTruthy();
  });
});
