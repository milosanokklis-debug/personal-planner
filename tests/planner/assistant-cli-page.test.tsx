// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssistantClient } from "@/app/(app)/assistant/assistant-client";

type Opts = { backend: "api" | "cli"; replyBackend?: "api" | "cli"; cliAsks?: number; hang?: boolean };

function mockFetch(o: Opts) {
  const fn = vi.fn((url: string, init?: RequestInit) => {
    const json = (status: number, body: unknown) =>
      Promise.resolve({ ok: status < 400, status, json: async () => body } as Response);
    if (url === "/api/assistant" && init?.method === "POST") {
      if (o.hang) return new Promise<Response>(() => {});
      return json(200, { reply: "Done", backend: o.replyBackend ?? o.backend });
    }
    if (url === "/api/assistant")
      return json(200, { enabled: true, model: "haiku", monthSpendUsd: 0, cliAsks: o.cliAsks ?? 0, backend: o.backend, history: [] });
    return json(200, { sessions: [] });
  });
  vi.stubGlobal("fetch", fn);
}

async function ask() {
  fireEvent.change(await screen.findByLabelText("Message"), { target: { value: "hi" } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
}

beforeEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

describe("assistant backend UI", () => {
  it("AC-2.1 badge shows the backend that answered", async () => {
    mockFetch({ backend: "api", replyBackend: "cli" });
    render(<AssistantClient />);
    expect(await screen.findByText("API key")).toBeTruthy();
    await ask();
    expect(await screen.findByText("Claude Code subscription")).toBeTruthy();
    expect(screen.queryByText("API key")).toBeNull();
    cleanup();
    mockFetch({ backend: "cli", replyBackend: "api" });
    render(<AssistantClient />);
    expect(await screen.findByText("Claude Code subscription")).toBeTruthy();
    await ask();
    expect(await screen.findByText("API key")).toBeTruthy();
  });

  it("AC-2.2 spend panel shows API spend and CLI asks", async () => {
    mockFetch({ backend: "cli", cliAsks: 3 });
    render(<AssistantClient />);
    expect(await screen.findByText(/Estimated spend this month \$0\.00/)).toBeTruthy();
    expect(screen.getByText(/3 asks via Claude Code subscription/)).toBeTruthy();
  });

  it("AC-2.3 thinking status mentions 2 minutes on the CLI backend only", async () => {
    mockFetch({ backend: "cli", hang: true });
    render(<AssistantClient />);
    await ask();
    expect((await screen.findByRole("status")).textContent).toMatch(/up to 2 minutes/);
    cleanup();
    mockFetch({ backend: "api", hang: true });
    render(<AssistantClient />);
    await ask();
    expect((await screen.findByRole("status")).textContent).toBe("Thinking…");
  });
});
