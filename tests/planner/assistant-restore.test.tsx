// @vitest-environment jsdom
// RED tests for features the assistant-chat rewrite dropped (R1..R6).
// Assumed new optional AssistantChat props:
//   info?: {backend:"api"|"cli"; cliAsks; monthSpendUsd; model:"haiku"|"sonnet"}
//   plan?: {id,title,start,end,status}[]   (sessions to review; buttons "Accept|Skip|Move <title>")
// Per-question UI assumption: a textbox labelled /answer/i and a button named /send answer/i.
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.ALLOWED_EMAILS = "u1@x.test";

import { createHash } from "node:crypto";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantChat } from "@/components/assistant/assistant-chat";
import { ANSWER_CLASS } from "@/lib/triage/actions";
import { getDb, migrate } from "@/lib/db";
import { setModel } from "@/lib/agent/assistant";

const h = vi.hoisted(() => ({ token: undefined as string | undefined, cli: true }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "session" && h.token ? { name: n, value: h.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("@/lib/agent/cli", async (orig) => ({ ...(await orig<object>()), cliAvailable: () => h.cli }));

const ORIGIN = "https://planner.example.com";
const U = "u1";
const Chat = AssistantChat as unknown as React.ComponentType<Record<string, unknown>>;
const info = (o: Record<string, unknown> = {}) => ({ backend: "api", cliAsks: 0, monthSpendUsd: 0, model: "haiku", ...o });
const future = (hrs: number) => new Date(Date.now() + hrs * 3_600_000).toISOString();
const PLAN = [{ id: "s1", title: "Deep work", start: future(24), end: future(26), status: "planned" }];

type Handler = (url: string, init?: RequestInit) => { status: number; body: unknown } | Promise<Response>;
function mockFetch(handler: Handler = () => ({ status: 200, body: {} })) {
  const fn = vi.fn((url: string, init?: RequestInit) => {
    const r = handler(String(url), init);
    if (r instanceof Promise) return r;
    return Promise.resolve({ ok: r.status < 400, status: r.status, json: async () => r.body } as Response);
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
const calls = (fn: ReturnType<typeof mockFetch>, url: string, method: string) =>
  fn.mock.calls.filter(([u, i]) => u === url && (i as RequestInit | undefined)?.method === method);
const bodyOf = (c: unknown[]) => JSON.parse(String((c[1] as RequestInit).body));

const login = () => {
  const token = "tok-restore";
  getDb()
    .prepare("INSERT OR REPLACE INTO auth_sessions(id,user_id,token_hash,expires_at,mfa_verified_at) VALUES(?,?,?,?,?)")
    .run("s-r", U, createHash("sha256").update(token).digest("hex"), new Date(Date.now() + 864e5).toISOString(), new Date().toISOString());
  h.token = token;
};
const addQuestion = (id: string) =>
  getDb().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES(?,?,'other','todo',?,'Keep it?')").run(id, U, id);

beforeEach(() => {
  h.cli = true;
  const db = getDb();
  migrate(db);
  for (const t of ["memories", "event_triage", "triage_rules", "questions", "planned_sessions", "events", "auth_sessions", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  login();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
});

describe("R1 model picker", () => {
  it("R1 initial value is the saved model and changing it PUTs /api/assistant/model", async () => {
    const fn = mockFetch();
    render(<Chat history={[]} questions={[]} info={info({ model: "haiku" })} />);
    const sel = screen.getByLabelText("Model") as HTMLSelectElement;
    expect(sel.value).toBe("haiku");
    fireEvent.change(sel, { target: { value: "sonnet" } });
    await waitFor(() => expect(calls(fn, "/api/assistant/model", "PUT")).toHaveLength(1));
    expect(bodyOf(calls(fn, "/api/assistant/model", "PUT")[0])).toEqual({ model: "sonnet" });
  });

  it("R1 reverts the select and shows an error when the PUT fails", async () => {
    mockFetch((url) => (url === "/api/assistant/model" ? { status: 500, body: {} } : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info({ model: "haiku" })} />);
    const sel = screen.getByLabelText("Model") as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: "sonnet" } });
    expect(await screen.findByText("Could not change the model.")).toBeTruthy();
    expect(sel.value).toBe("haiku");
  });

  it("R1 defaults to sonnet without info", () => {
    mockFetch();
    render(<Chat history={[]} questions={[]} />);
    expect((screen.getByLabelText("Model") as HTMLSelectElement).value).toBe("sonnet");
  });

  it("R1 429 from POST /api/assistant shows a limit-reached message", async () => {
    mockFetch((url, init) => (init?.method === "POST" && url === "/api/assistant" ? { status: 429, body: { error: "Too many requests" } } : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info()} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/limit reached/i);
  });
});

describe("R1 extras", () => {
  it("R1 non-429 failure (502) does not show the limit-reached text", async () => {
    mockFetch((url, init) => (init?.method === "POST" && url === "/api/assistant" ? { status: 502, body: { error: "upstream down" } } : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info()} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    const t = (await screen.findByRole("alert")).textContent ?? "";
    expect(t).not.toMatch(/limit reached/i);
    expect(t).toMatch(/upstream down/);
  });

  it("R1 chosen model is sent in the POST /api/assistant body", async () => {
    const fn = mockFetch((url, init) => (init?.method === "POST" ? { status: 200, body: { reply: "ok" } } : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info({ model: "sonnet" })} />);
    fireEvent.change(screen.getByLabelText("Model"), { target: { value: "haiku" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls(fn, "/api/assistant", "POST")).toHaveLength(1));
    expect(bodyOf(calls(fn, "/api/assistant", "POST")[0])).toEqual({ message: "hi", model: "haiku" });
  });
});

describe("R2 plan review", () => {
  it("R2 shows Accept, Skip and Move per plan session", () => {
    mockFetch();
    render(<Chat history={[]} questions={[]} plan={PLAN} />);
    expect(screen.getByText("Deep work")).toBeTruthy();
    for (const n of ["Accept Deep work", "Skip Deep work", "Move Deep work"]) expect(screen.getByRole("button", { name: n })).toBeTruthy();
  });

  it("R2 Accept POSTs action:accept to /api/planner/sessions/s1 and updates the UI", async () => {
    const fn = mockFetch(() => ({ status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} plan={PLAN} />);
    fireEvent.click(screen.getByRole("button", { name: "Accept Deep work" }));
    await waitFor(() => expect(calls(fn, "/api/planner/sessions/s1", "POST")).toHaveLength(1));
    expect(bodyOf(calls(fn, "/api/planner/sessions/s1", "POST")[0])).toMatchObject({ action: "accept" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Accept Deep work" })).toBeNull());
  });

  it("R2 Skip POSTs action:reject (the only server-accepted skip action)", async () => {
    const fn = mockFetch();
    render(<Chat history={[]} questions={[]} plan={PLAN} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip Deep work" }));
    await waitFor(() => expect(calls(fn, "/api/planner/sessions/s1", "POST")).toHaveLength(1));
    expect(bodyOf(calls(fn, "/api/planner/sessions/s1", "POST")[0])).toEqual({ action: "reject" });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Skip Deep work" })).toBeNull());
  });

  it("R2 Move POSTs {action:move,start,end} with valid future ISO times the route accepts", async () => {
    const fn = mockFetch();
    render(<Chat history={[]} questions={[]} plan={PLAN} />);
    fireEvent.click(screen.getByRole("button", { name: "Move Deep work" }));
    const local = (hrs: number) => {
      const d = new Date(Date.now() + hrs * 3_600_000);
      const p = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
    };
    fireEvent.change(screen.getByLabelText("New start"), { target: { value: local(48) } });
    fireEvent.change(screen.getByLabelText("New end"), { target: { value: local(49) } });
    fireEvent.click(screen.getByRole("button", { name: "Save move" }));
    await waitFor(() => expect(calls(fn, "/api/planner/sessions/s1", "POST")).toHaveLength(1));
    const b = bodyOf(calls(fn, "/api/planner/sessions/s1", "POST")[0]);
    expect(Object.keys(b).sort()).toEqual(["action", "end", "start"]);
    expect(b.action).toBe("move");
    expect(Date.parse(b.start)).toBeGreaterThan(Date.now());
    expect(Date.parse(b.end)).toBeGreaterThan(Date.parse(b.start));

    // The real route accepts exactly this body.
    getDb().prepare("INSERT INTO planned_sessions(id,user_id,title,\"start\",\"end\") VALUES('s1',?,'Deep work',?,?)").run(U, PLAN[0].start, PLAN[0].end);
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    const res = await POST(
      new Request(`${ORIGIN}/api/planner/sessions/s1`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(b) }),
      { params: Promise.resolve({ id: "s1" }) },
    );
    expect(res.status).toBe(200);
  });

  it("R2 the UI Skip body is accepted by the real route", async () => {
    getDb().prepare("INSERT INTO planned_sessions(id,user_id,title,\"start\",\"end\") VALUES('s1',?,'Deep work',?,?)").run(U, PLAN[0].start, PLAN[0].end);
    const fn = mockFetch();
    render(<Chat history={[]} questions={[]} plan={PLAN} />);
    fireEvent.click(screen.getByRole("button", { name: "Skip Deep work" }));
    await waitFor(() => expect(calls(fn, "/api/planner/sessions/s1", "POST")).toHaveLength(1));
    const { POST } = await import("@/app/api/planner/sessions/[id]/route");
    const res = await POST(
      new Request(`${ORIGIN}/api/planner/sessions/s1`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(bodyOf(calls(fn, "/api/planner/sessions/s1", "POST")[0])) }),
      { params: Promise.resolve({ id: "s1" }) },
    );
    expect(res.status).toBe(200);
  });
});

describe("R3 backend info", () => {
  it("R3 api backend shows API badge and monthly spend", () => {
    mockFetch();
    render(<Chat history={[]} questions={[]} info={info({ backend: "api", monthSpendUsd: 1.234 })} />);
    expect(screen.getByText("API")).toBeTruthy();
    expect(screen.getByText(/\$1\.23/)).toBeTruthy();
  });

  it("R3 cli backend shows Claude Code badge and ask count", () => {
    mockFetch();
    render(<Chat history={[]} questions={[]} info={info({ backend: "cli", cliAsks: 3 })} />);
    expect(screen.getByText("Claude Code")).toBeTruthy();
    expect(screen.getByText(/3 asks/)).toBeTruthy();
  });

  it("R3 waiting on cli backend says it can take up to 2 minutes; api does not", async () => {
    mockFetch((url, init) => (init?.method === "POST" ? (new Promise<Response>(() => {}) as never) : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info({ backend: "cli" })} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText(/Claude Code can take up to 2 minutes/)).toBeTruthy();
    cleanup();
    mockFetch((url, init) => (init?.method === "POST" ? (new Promise<Response>(() => {}) as never) : { status: 200, body: {} }));
    render(<Chat history={[]} questions={[]} info={info({ backend: "api" })} />);
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await screen.findByText("Thinking...");
    expect(screen.queryByText(/2 minutes/)).toBeNull();
  });
});

describe("R4 disabled page", () => {
  it("R4 /questions explains the assistant is off and renders no message form", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    h.cli = false;
    const { default: Page } = await import("@/app/(app)/questions/page");
    render(await Page());
    expect(screen.getByText(/Assistant chat is off — the server has no ANTHROPIC_API_KEY/)).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("R4 with a key set the page renders Message field and Send button", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    h.cli = false;
    mockFetch();
    const { default: Page } = await import("@/app/(app)/questions/page");
    render(await Page());
    expect(screen.getByLabelText("Message")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send" })).toBeTruthy();
  });

  it("R4 page passes info and plan to the chat (saved model, badge, plan row)", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-test";
    h.cli = false;
    mockFetch();
    setModel(getDb(), U, "haiku");
    getDb().prepare("INSERT INTO planned_sessions(id,user_id,title,\"start\",\"end\",status,source) VALUES('s1',?,'Deep work',?,?,'planned','deterministic')").run(U, PLAN[0].start, PLAN[0].end);
    const { default: Page } = await import("@/app/(app)/questions/page");
    render(await Page());
    expect((screen.getByLabelText("Model") as HTMLSelectElement).value).toBe("haiku");
    expect(screen.getByText("API")).toBeTruthy();
    expect(screen.getByText("Deep work")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Accept Deep work" })).toBeTruthy();
  });
});

describe("R5 question answers", () => {
  const Q = [{ id: "q1", prompt: "Keep it?" }];
  it.each([
    ["Required", "required"],
    ["Optional", "optional"],
    ["Skip", "skip"],
    ["Skip all like this", "skip_all"],
  ])("R5 button %s POSTs answer %s", async (label, answer) => {
    const fn = mockFetch();
    render(<Chat history={[]} questions={Q} />);
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(calls(fn, "/api/questions/q1", "POST")).toHaveLength(1));
    expect(bodyOf(calls(fn, "/api/questions/q1", "POST")[0])).toEqual({ answer });
  });

  it("R5 free-text field POSTs {answer, text}", async () => {
    const fn = mockFetch();
    render(<Chat history={[]} questions={Q} />);
    fireEvent.change(screen.getByRole("textbox", { name: /answer/i }), { target: { value: "Only mornings" } });
    fireEvent.click(screen.getByRole("button", { name: /send answer/i }));
    await waitFor(() => expect(calls(fn, "/api/questions/q1", "POST")).toHaveLength(1));
    const b = bodyOf(calls(fn, "/api/questions/q1", "POST")[0]);
    expect(b.text).toBe("Only mornings");
    expect(typeof b.answer).toBe("string");
    expect(Object.hasOwn(ANSWER_CLASS, b.answer)).toBe(true);
  });

  it("R5 question disappears after a 200", async () => {
    mockFetch();
    render(<Chat history={[]} questions={Q} />);
    fireEvent.click(screen.getByRole("button", { name: "Required" }));
    await waitFor(() => expect(screen.queryByText("Keep it?")).toBeNull());
  });

  it("R5 question stays after a failure", async () => {
    mockFetch(() => ({ status: 409, body: { error: "already answered" } }));
    render(<Chat history={[]} questions={Q} />);
    fireEvent.click(screen.getByRole("button", { name: "Required" }));
    await screen.findByRole("alert");
    expect(screen.getByText("Keep it?")).toBeTruthy();
  });
});

describe("R6 answer_question text creates a preference memory", () => {
  const memories = () => getDb().prepare("SELECT kind, content FROM memories WHERE user_id=?").all(U);
  const qState = (id: string) => getDb().prepare("SELECT status, answer FROM questions WHERE id=?").get(id);

  it("R6 model action saves no memory; REST path with text saves a preference memory (decision a)", async () => {
    addQuestion("qa");
    addQuestion("qb");
    const { applyActions } = await import("@/lib/agent/assistant/actions");
    const r = applyActions(getDb(), U, [{ type: "answer_question", id: "qa", answer: "optional", text: "Only mornings" }]);
    expect(r.rejected).toEqual([]);
    expect(memories()).toEqual([]);
    const stateA = qState("qa");
    getDb().prepare("DELETE FROM memories").run();

    const { POST } = await import("@/app/api/questions/[id]/route");
    const res = await POST(
      new Request(`${ORIGIN}/api/questions/qb`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: ORIGIN },
        body: JSON.stringify({ answer: "optional", text: "Only mornings" }),
      }),
      { params: Promise.resolve({ id: "qb" }) },
    );
    expect(res.status).toBeLessThan(300);
    expect(memories()).toEqual([{ kind: "preference", content: "Only mornings" }]);
    expect(qState("qb")).toEqual(stateA);
  });

  const addEventQuestion = (qid: string, eid: string, title: string) => {
    getDb().prepare("INSERT INTO events(id,user_id,source,external_id,title,\"start\",\"end\") VALUES(?,?,'google',?,?,?,?)").run(eid, U, eid, title, future(5), future(6));
    getDb().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES(?,?,'other','event',?,'Skip?')").run(qid, U, eid);
  };
  const triage = (eid: string) => getDb().prepare("SELECT class FROM event_triage WHERE event_id=?").all(eid);
  const rules = () => getDb().prepare("SELECT title_norm, class, origin FROM triage_rules WHERE user_id=?").all(U);
  const viaRest = (id: string, body: unknown) =>
    import("@/app/api/questions/[id]/route").then(({ POST }) =>
      POST(new Request(`${ORIGIN}/api/questions/${id}`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) }), {
        params: Promise.resolve({ id }),
      }),
    );

  it("R6 event-ref skip_all: model path rejects and writes nothing; REST button path still applies", async () => {
    addEventQuestion("qe1", "e1", "Standup");
    const { applyActions } = await import("@/lib/agent/assistant/actions");
    const before = qState("qe1");
    const r = applyActions(getDb(), U, [{ type: "answer_question", id: "qe1", answer: "skip_all" }]);
    expect(r.rejected).toEqual([{ type: "answer_question", reason: "skip_all is only available from the question buttons" }]);
    expect(triage("e1")).toEqual([]);
    expect(rules()).toEqual([]);
    expect(qState("qe1")).toEqual(before);
    for (const t of ["event_triage", "triage_rules", "events", "questions"]) getDb().prepare(`DELETE FROM ${t}`).run();
    addEventQuestion("qe2", "e2", "Standup");
    expect((await viaRest("qe2", { answer: "skip_all" })).status).toBeLessThan(300);
    expect(triage("e2")).toEqual([{ class: "noise" }]);
    expect(rules().length).toBe(1);
  });

  it("R6 blank and whitespace text creates no memory on either path", async () => {
    const { applyActions } = await import("@/lib/agent/assistant/actions");
    for (const text of ["", "   \n\t "]) {
      for (const t of ["memories", "questions"]) getDb().prepare(`DELETE FROM ${t}`).run();
      addQuestion("qa");
      addQuestion("qb");
      applyActions(getDb(), U, [{ type: "answer_question", id: "qa", answer: "optional", text }]);
      expect(memories()).toEqual([]);
      expect((await viaRest("qb", { answer: "optional", text })).status).toBeLessThan(300);
      expect(memories()).toEqual([]);
    }
  });
});
