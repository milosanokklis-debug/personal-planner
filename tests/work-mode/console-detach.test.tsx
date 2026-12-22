// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { ConsolePane } from "@/components/work-mode/console-pane";
import { JobChatPane } from "@/components/work-mode/job-chat-pane";
import { ProjectConsole } from "@/components/work-mode/project-console";

type Res = { 0: { transcript: string }; length: 1; isFinal: boolean };
class FakeRecognition {
  static last: FakeRecognition | null = null;
  onresult: ((e: { resultIndex: number; results: Res[] }) => void) | null = null;
  onerror = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn(() => this.onend?.());
  constructor() {
    FakeRecognition.last = this;
  }
}
const w = window as unknown as Record<string, unknown>;
const TERMINAL = { lane: "work", terminal: 7, name: "Billing", project_id: "p1", state: "idle", session_id: null, reset_at: null, status: null, last_seq: 0, pending: { owner: false, events: 0 }, turn: null };

let projectConsole: { status: number; body: unknown };
let posts: { url: string; body: unknown }[] = [];

beforeEach(() => {
  localStorage.clear();
  posts = [];
  projectConsole = { status: 200, body: TERMINAL };
  nav.push.mockClear();
  w.webkitSpeechRecognition = FakeRecognition;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      if (url.startsWith("/api/ops/projects/")) return Response.json(TERMINAL, { status: 201 });
      return Response.json({ seq: 1, lane: "work", terminal: 1, role: "owner", kind: "text", body: { text: "x" }, created_at: "2026-12-19T00:00:00Z" }, { status: 201 });
    }
    if (url.startsWith("/api/ops/projects/")) return Response.json(projectConsole.body, { status: projectConsole.status });
    if (url.startsWith("/api/ops/jobs/")) return Response.json([]);
    return Response.json({ console: TERMINAL, messages: [] });
  }));
});
afterEach(() => {
  cleanup();
  delete w.webkitSpeechRecognition;
  vi.unstubAllGlobals();
});

const type = (box: HTMLElement, text: string) => {
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
};
const dictate = (transcript: string) => {
  fireEvent.click(screen.getByRole("button", { name: /^Dictate into/ }));
  act(() => FakeRecognition.last!.onresult!({ resultIndex: 0, results: [{ 0: { transcript }, length: 1, isFinal: true }] }));
};

describe.each([
  ["the lane console", () => {
    render(<ConsolePane lane="work" initial={{ console: TERMINAL as never, messages: [] }} />);
  }, "/api/ops/console/work/messages"],
  ["a started project console", () => {
    render(<ProjectConsole projectId="p1" lane="work" />);
  }, "/api/ops/console/work/messages?terminal=7"],
  ["a project console not opened yet", () => {
    projectConsole = { status: 404, body: { error: "no_console" } };
    render(<ProjectConsole projectId="p1" lane="work" />);
  }, "/api/ops/console/work/messages?terminal=7"],
  ["a job's Qualifier chat", () => {
    render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
  }, "/api/ops/jobs/j1/chat"],
])("back to the Concierge from %s", (_name, open, url) => {
  it("the typed phrase posts nothing and goes to the Concierge", async () => {
    open();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    type(box, "Back to concierge.");
    await waitFor(() => expect(nav.push.mock.calls).toEqual([["/ops/work-mode/concierge"]]));
    expect(posts).toEqual([]);
    expect(box.value).toBe("");
  });

  it("the dictated phrase does the same", async () => {
    open();
    await screen.findByRole("textbox");
    dictate("concierge, take over. send that");
    await waitFor(() => expect(nav.push.mock.calls).toEqual([["/ops/work-mode/concierge"]]));
    expect(posts).toEqual([]);
  });

  it.each(["back to concierge", "back to concierge send that"])("dictated after unsent text (%s): nothing is posted and the text stays", async (phrase) => {
    open();
    const box = (await screen.findByRole("textbox")) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "what failed" } });
    dictate(phrase);
    await waitFor(() => expect(nav.push.mock.calls).toEqual([["/ops/work-mode/concierge"]]));
    expect(posts).toEqual([]);
    expect(box.value).toBe("what failed");
  });

  it("other text posts as before", async () => {
    open();
    type(await screen.findByRole("textbox"), "move the button back to concierge");
    await waitFor(() => expect(posts.at(-1)).toEqual({ url, body: { text: "move the button back to concierge" } }));
    expect(nav.push).not.toHaveBeenCalled();
  });
});
