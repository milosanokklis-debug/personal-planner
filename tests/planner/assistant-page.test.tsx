// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantClient } from "@/app/(app)/assistant/assistant-client";

const future = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const SESSIONS = [
  { id: "s1", goal_id: null, title: "Deep work", start: future(24), end: future(26), status: "planned", locked: 0, source: "agent" },
  { id: "s2", goal_id: null, title: "My own", start: future(30), end: future(31), status: "planned", locked: 1, source: "user" },
];

type Handler = (url: string, init?: RequestInit) => { status: number; body: unknown };
function mockFetch(h: Handler) {
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const r = h(String(url), init);
    return { ok: r.status < 400, status: r.status, json: async () => r.body } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("assistant page", () => {
  it("AC-8.1 disabled: chat hidden behind explanation, review list still shows", async () => {
    mockFetch((url) =>
      url === "/api/assistant"
        ? { status: 200, body: { enabled: false, model: "haiku", monthSpendUsd: 0, history: [] } }
        : { status: 200, body: { sessions: SESSIONS } },
    );
    render(<AssistantClient />);
    expect(await screen.findByText(/Assistant chat is off — the server has no ANTHROPIC_API_KEY/)).toBeTruthy();
    expect(screen.queryByLabelText("Message")).toBeNull();
    expect(await screen.findByText("Deep work")).toBeTruthy();
    expect(screen.queryByText("My own")).toBeNull();
  });

  it("AC-8.2 enabled: send shows reply, proposals, model and spend; Add to plan posts", async () => {
    const fn = mockFetch((url, init) => {
      if (url === "/api/assistant" && init?.method === "POST")
        return { status: 200, body: { reply: "Here is a plan", sessions: [{ title: "Write", start: future(48), end: future(49) }] } };
      if (url === "/api/assistant") return { status: 200, body: { enabled: true, model: "sonnet", monthSpendUsd: 1.234, history: [] } };
      if (url === "/api/planner/sessions" && init?.method === "POST") return { status: 201, body: { id: "n" } };
      return { status: 200, body: { sessions: [] } };
    });
    render(<AssistantClient />);
    const box = await screen.findByLabelText("Message");
    expect(await screen.findByText(/Estimated spend this month \$1\.23/)).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Sonnet" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByText("Nothing to review right now.")).toBeTruthy();
    fireEvent.change(box, { target: { value: "plan my week" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Here is a plan")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Add to plan: Write" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Add to plan: Write" }).textContent).toBe("Added"));
    const post = fn.mock.calls.find(([u, i]) => u === "/api/planner/sessions" && i?.method === "POST");
    expect(JSON.parse(String(post?.[1]?.body)).title).toBe("Write");
  });

  it("shows a limit message on 429 and saves model choice", async () => {
    const fn = mockFetch((url, init) => {
      if (url === "/api/assistant" && init?.method === "POST") return { status: 429, body: { error: "Too many requests" } };
      if (url === "/api/assistant/model") return { status: 200, body: { model: "sonnet" } };
      if (url === "/api/assistant") return { status: 200, body: { enabled: true, model: "haiku", monthSpendUsd: 0, history: [] } };
      return { status: 200, body: { sessions: [] } };
    });
    render(<AssistantClient />);
    fireEvent.click(await screen.findByRole("radio", { name: "Sonnet" }));
    await waitFor(() => expect(fn.mock.calls.some(([u, i]) => u === "/api/assistant/model" && i?.method === "PUT")).toBe(true));
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hi" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/limit reached/i);
  });

  it("Accept posts the action for a review session", async () => {
    const fn = mockFetch((url) =>
      url === "/api/assistant"
        ? { status: 200, body: { enabled: false, model: "haiku", monthSpendUsd: 0, history: [] } }
        : { status: 200, body: { sessions: SESSIONS } },
    );
    render(<AssistantClient />);
    fireEvent.click(await screen.findByRole("button", { name: "Accept Deep work" }));
    await waitFor(() => expect(fn.mock.calls.some(([u]) => u === "/api/planner/sessions/s1")).toBe(true));
  });
});
