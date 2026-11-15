// @vitest-environment jsdom
// Red tests: the assistant acts without asking (AC-6.1..6.5).
process.env.DATABASE_PATH = ":memory:";

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { listGoals } from "@/lib/goals";
import { applyActions } from "@/lib/agent/assistant/actions";
import { ASSISTANT_SYSTEM, assistantContext } from "@/lib/agent/assistant/chat";

const h = vi.hoisted(() => ({ model: vi.fn(), runReplan: vi.fn(), scheduleReplan: vi.fn(), uid: "u1" }));
vi.mock("@/lib/agent/assistant/chat", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/assistant/chat")>()),
  callAssistantModel: (...a: unknown[]) => h.model(...a),
}));
vi.mock("@/lib/agent/assistant", async (orig) => ({
  ...(await orig<typeof import("@/lib/agent/assistant")>()),
  assistantEnabled: () => true,
}));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => ({ id: h.uid, email: `${h.uid}@x.test` }) }));
vi.mock("@/lib/triage/replan", () => ({
  runReplan: (...a: unknown[]) => h.runReplan(...a),
  scheduleReplan: (...a: unknown[]) => h.scheduleReplan(...a),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/todo", useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const db = () => getDb();
const apply = (userId: string, actions: unknown) => applyActions(db(), userId, actions);
const goal = (extra: object = {}) => ({ type: "add_goal", title: "Learn piano", kind: "personal", duration_min: 30, frequency: "3x/week", ...extra });
const PROMPT = "Should the gym be required?";
const res = (b: unknown) => ({ ok: true, status: 200, json: async () => b }) as Response;

beforeEach(() => {
  migrate(db());
  for (const t of ["goals", "questions", "assistant_messages", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "other-user"]) db().prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `sub-${id}`, `${id}@x.test`);
  h.uid = "u1";
  h.model.mockReset();
  h.runReplan.mockReset().mockResolvedValue(undefined);
  h.scheduleReplan.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("system prompt", () => {
  it("AC-6.1 tells the model never to ask the user a question; pick a default and say what it chose", () => {
    expect(ASSISTANT_SYSTEM).toMatch(/never ask the user/i);
    expect(ASSISTANT_SYSTEM).not.toContain("Never ask a question an earlier answer");
    expect(ASSISTANT_SYSTEM).toMatch(/(pick|choose|use) a sensible default/i);
    expect(ASSISTANT_SYSTEM).toMatch(/default/i);
    expect(ASSISTANT_SYSTEM).toMatch(/say what (you|it) chose|state what you chose|tell the user what you chose/i);
  });
  it("AC-6.1 no longer mentions answering questions", () => {
    expect(ASSISTANT_SYSTEM).not.toMatch(/answer_question/);
    expect(ASSISTANT_SYSTEM).not.toMatch(/answering questions|answered_questions/i);
  });
});

describe("add_goal", () => {
  it("AC-6.2 applyActions creates the goal for userId and ignores a user_id field", () => {
    const r = apply("u1", [goal({ user_id: "other-user" })]);
    expect(r.rejected).toEqual([]);
    expect(r.applied).toHaveLength(1);
    const g = listGoals(db(), "u1")[0];
    expect(g.title).toBe("Learn piano");
    expect(g.kind).toBe("personal");
    expect(g.duration_min).toBe(30);
    expect(g.frequency).toBe("3x/week");
    expect(listGoals(db(), "other-user")).toHaveLength(0);
  });

  it("AC-6.2 POST /api/assistant creates the goal for the session user and re-plans for that user", async () => {
    h.model.mockResolvedValue(JSON.stringify({ reply: "Added piano.", actions: [goal({ user_id: "other-user" })] }));
    const { POST } = await import("@/app/api/assistant/route");
    const r = await POST(
      new Request("http://localhost/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ message: "I want to learn piano" }),
      }),
    );
    expect(r.status).toBe(200);
    expect(listGoals(db(), "u1").map((g) => g.title)).toEqual(["Learn piano"]);
    expect(listGoals(db(), "other-user")).toHaveLength(0);
    const calls = [...h.runReplan.mock.calls, ...h.scheduleReplan.mock.calls];
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => (c[0] as { id: string }).id === "u1")).toBe(true);
    const dates = calls[0][1] as unknown;
    expect(Array.isArray(dates)).toBe(true);
    expect((dates as unknown[]).length).toBeGreaterThan(0);
    for (const d of dates as unknown[]) expect(d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("AC-6.5 POST reply states the chosen kind, duration, priority and frequency", async () => {
    h.model.mockResolvedValue(JSON.stringify({ reply: "Added.", actions: [goal({ kind: "bogus", duration_min: 99999, priority: 50, frequency: "whenever" })] }));
    const { POST } = await import("@/app/api/assistant/route");
    const r = await POST(
      new Request("http://localhost/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ message: "add a goal" }),
      }),
    );
    const body = (await r.json()) as { reply: string; applied: { summary: string }[] };
    expect(body.reply).toMatch(/personal/);
    expect(body.reply).toMatch(/720/);
    expect(body.applied[0].summary).toMatch(/priority 3|3/);
    expect(body.applied[0].summary).toMatch(/frequency/i);
    expect(listGoals(db(), "u1")[0].frequency ?? null).toBeNull();
  });

  it("AC-6.5 omitted kind defaults to personal", () => {
    const g0: Record<string, unknown> = goal();
    delete g0.kind;
    expect(apply("u1", [g0]).rejected).toEqual([]);
    expect(listGoals(db(), "u1")[0].kind).toBe("personal");
  });

  it("AC-6.5 non-numeric duration and non-integer priority still create the goal", () => {
    const r = apply("u1", [goal({ duration_min: "abc", priority: 1.5 })]);
    expect(r.rejected).toEqual([]);
    const g = listGoals(db(), "u1")[0];
    expect(g).toBeDefined();
    if (g.duration_min !== null) {
      expect(g.duration_min).toBeGreaterThanOrEqual(5);
      expect(g.duration_min).toBeLessThanOrEqual(720);
    }
    expect(g.priority).toBeGreaterThanOrEqual(0);
    expect(g.priority).toBeLessThanOrEqual(3);
  });

  it("AC-6.5 bad kind, huge duration, out-of-range priority: goal created with defaults and clamps", () => {
    const r = apply("u1", [goal({ kind: "bogus", duration_min: 99999, priority: 50, frequency: "whenever" })]);
    expect(r.rejected).toEqual([]);
    const g = listGoals(db(), "u1");
    expect(g).toHaveLength(1);
    expect(g[0].kind).toBe("personal");
    expect(g[0].duration_min).toBe(720);
    expect(g[0].priority).toBe(3);
  });

  it("AC-6.5 low values clamp up and a missing frequency still creates the goal", () => {
    const noFreq: Record<string, unknown> = goal({ duration_min: 1, priority: -4 });
    delete noFreq.frequency;
    expect(apply("u1", [noFreq]).rejected).toEqual([]);
    const g = listGoals(db(), "u1")[0];
    expect(g?.duration_min).toBe(5);
    expect(g?.priority).toBe(0);
  });

  it("AC-6.5 the applied summary says what was chosen", () => {
    const r = apply("u1", [goal({ kind: "bogus", duration_min: 99999, priority: 50 })]);
    const s = r.applied[0]?.summary ?? "";
    expect(s).toMatch(/personal/);
    expect(s).toMatch(/720/);
  });
});

describe("answer_question", () => {
  it("AC-6.3 is rejected as unknown and changes nothing", () => {
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('Q1','u1','other','todo','T1','Which?')").run();
    const r = apply("u1", [{ type: "answer_question", id: "Q1", answer: "skip" }]);
    expect(r.applied).toHaveLength(0);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].reason).toMatch(/unknown/);
    expect((db().prepare("SELECT status FROM questions WHERE id='Q1'").get() as { status: string }).status).toBe("open");
  });
});

describe("UI shows no questions", () => {
  const chatPath = "../../src/components/assistant/assistant-chat";
  const extra = { questions: [{ id: "q1", prompt: PROMPT, options: ["required", "optional", "skip"] }] } as never;

  it("AC-6.4 AssistantChat does not render an open question prompt", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => res({})));
    const { AssistantChat } = await import(/* @vite-ignore */ chatPath);
    render(createElement(AssistantChat, { history: [], ...(extra as object) }));
    expect(screen.queryByText(PROMPT)).toBeNull();
  });

  it("AC-6.4 the launcher with chat disabled does not show a question", async () => {
    const q = { id: "q1", prompt: PROMPT, options: ["required"] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/questions"
          ? res({ questions: [q], count: 1 })
          : url === "/api/assistant"
            ? res({ history: [], questions: [q], info: { backend: "api", cliAsks: 0, monthSpendUsd: 0, model: "sonnet" }, enabled: false })
            : res({}),
      ),
    );
    const { AssistantLauncher } = await import("@/components/assistant/assistant-launcher");
    render(createElement(AssistantLauncher));
    fireEvent.click(screen.getByRole("button", { name: /open assistant/i }));
    await screen.findByText(/chat is off/i);
    expect(screen.queryByText(PROMPT)).toBeNull();
  });

  it("AC-6.4 the launcher does not show a question served by /api/questions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === "/api/questions"
          ? res({ questions: [{ id: "q1", prompt: PROMPT, options: ["required"] }], count: 1 })
          : url === "/api/assistant"
            ? res({ history: [], info: { backend: "api", cliAsks: 0, monthSpendUsd: 0, model: "sonnet" }, enabled: true })
            : res({}),
      ),
    );
    const { AssistantLauncher } = await import("@/components/assistant/assistant-launcher");
    render(createElement(AssistantLauncher));
    fireEvent.click(screen.getByRole("button", { name: /open assistant/i }));
    await screen.findByLabelText("Message");
    expect(screen.queryByText(PROMPT)).toBeNull();
  });
});

describe("assistantContext", () => {
  it("AC-6.4 omits open and answered questions", () => {
    db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('Q9','u1','other','todo','T1',?)").run(PROMPT);
    const out = assistantContext("u1", new Date());
    const parsed = JSON.parse(out) as Record<string, unknown>;
    expect(parsed).not.toHaveProperty("open_questions");
    expect(parsed).not.toHaveProperty("answered_questions");
    expect(out).not.toContain(PROMPT);
  });
});
