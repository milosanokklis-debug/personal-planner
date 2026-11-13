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
import { getDb, migrate } from "@/lib/db";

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

const U = "u1";
const Chat = AssistantChat as unknown as React.ComponentType<Record<string, unknown>>;
const info = (o: Record<string, unknown> = {}) => ({ backend: "api", cliAsks: 0, monthSpendUsd: 0, model: "haiku", ...o });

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
