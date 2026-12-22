// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sp = vi.hoisted(() => ({ speak: vi.fn(async () => true), setEnabled: vi.fn(), enabled: true }));
vi.mock("@/components/work-mode/use-speech", () => ({ useSpeech: () => sp, playSpeech: vi.fn() }));

import { ConciergePane } from "@/components/work-mode/concierge-pane";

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
const dictate = (transcript: string) =>
  act(() => FakeRecognition.last!.onresult!({ resultIndex: 0, results: [{ 0: { transcript }, length: 1, isFinal: true }] }));
const w = window as unknown as Record<string, unknown>;

let posts: { url: string; body: unknown }[] = [];
let gets: string[] = [];
const message = (seq: number, role: string, body: object) => ({ seq, terminal: 1, role, kind: "text", body, created_at: "2026-12-19T00:00:00Z" });

beforeEach(() => {
  localStorage.clear();
  posts = [];
  gets = [];
  sp.speak.mockClear();
  sp.setEnabled.mockClear();
  w.webkitSpeechRecognition = FakeRecognition;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ url, body: JSON.parse(String(init.body)) });
      return Response.json(message(20, "owner", {}), { status: 201 });
    }
    gets.push(url);
    const text = url.startsWith("/api/ops/concierge/") ? "Concierge here." : "Lane here.";
    return Response.json({ console: { state: "idle" }, messages: [message(21, "console", { text })] });
  }));
});
afterEach(() => {
  cleanup();
  delete w.webkitSpeechRecognition;
  vi.unstubAllGlobals();
});

const send = (text: string) => {
  fireEvent.change(screen.getByLabelText("Message to the Concierge"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};
const spoken = (text: string) => waitFor(() => expect(sp.speak).toHaveBeenCalledWith(text));

describe("connect and detach in the Concierge pane", () => {
  it("a connect sends nothing itself, then typed and dictated text go to that lane's console, status questions too", async () => {
    render(<ConciergePane />);
    send("connect me to the work console");
    expect(await screen.findByText("Connected to work console")).toBeTruthy();
    expect(posts).toEqual([]);

    send("what's blocked");
    await spoken("Work: Lane here.");
    fireEvent.click(screen.getByRole("button", { name: "Dictate into the Concierge message" }));
    dictate("retry the build send that");
    await waitFor(() => expect(posts).toEqual([
      { url: "/api/ops/console/work/messages", body: { text: "what's blocked", via: "concierge" } },
      { url: "/api/ops/console/work/messages", body: { text: "retry the build", via: "concierge" } },
    ]));
    expect(gets.every((u) => u.startsWith("/api/ops/console/work?after="))).toBe(true);
  });

  it("the dictated detach phrase is never sent, and the next message goes to the Concierge", async () => {
    render(<ConciergePane />);
    send("talk to hub");
    await screen.findByText("Connected to hub console");
    fireEvent.click(screen.getByRole("button", { name: "Dictate into the Concierge message" }));
    dictate("back to the concierge. send that");
    await waitFor(() => expect(screen.queryByText("Connected to hub console")).toBeNull());
    expect(posts).toEqual([]);

    send("retry it in work");
    await spoken("Concierge here.");
    expect(posts).toEqual([{ url: "/api/ops/concierge/messages", body: { text: "retry it in work" } }]);
  });

  it.each([["back to concierge send that"], ["back to concierge", "send that"]])("the phrase dictated after unsent text (%s) returns and posts nothing; the text stays and can be sent", async (...chunks) => {
    render(<ConciergePane />);
    send("talk to hub");
    await screen.findByText("Connected to hub console");
    const box = screen.getByLabelText("Message to the Concierge") as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "what failed" } });
    fireEvent.click(screen.getByRole("button", { name: "Dictate into the Concierge message" }));
    for (const c of chunks) dictate(c);
    await waitFor(() => expect(screen.queryByText("Connected to hub console")).toBeNull());
    expect(posts).toEqual([]);
    expect(box.value).toBe("what failed");

    dictate("in work send that");
    await waitFor(() => expect(posts).toEqual([{ url: "/api/ops/concierge/messages", body: { text: "what failed in work" } }]));
  });

  it("naming another lane while connected moves the connection", async () => {
    render(<ConciergePane />);
    send("talk to hub");
    await screen.findByText("Connected to hub console");
    send("talk to personal");
    await screen.findByText("Connected to personal console");
    expect(posts).toEqual([]);
  });

  it("test_78406412_log_and_speech_toggle survive a connect and a detach", async () => {
    render(<ConciergePane />);
    send("connect me to the work console");
    await screen.findByText("Connected to work console");
    send("retry it");
    await spoken("Work: Lane here.");
    send("concierge, take over");
    await waitFor(() => expect(screen.queryByText("Connected to work console")).toBeNull());
    const toggle = screen.getByRole("button", { name: /speech/i });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(sp.setEnabled).toHaveBeenCalledWith(false);
    cleanup();
    render(<ConciergePane />);
    expect(await screen.findByText("Lane here.")).toBeTruthy();
    expect(screen.getByText("concierge, take over")).toBeTruthy();
  });
});
