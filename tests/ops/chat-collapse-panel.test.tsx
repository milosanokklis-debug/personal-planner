// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/ops/chat-shape";

const msg = (i: number, reply = `reply ${i}`): ChatMessage => ({ id: `m${i}`, text: `text ${i}`, state: "sent", reply, created_at: "2026-11-28T10:00:00Z", sent_at: null, last_error: null });
const nine = Array.from({ length: 9 }, (_, i) => msg(i + 1));
let calls: { url: string; method: string }[] = [];
let served: ChatMessage[] = [];

beforeEach(() => {
  calls = [];
  served = nine;
  sessionStorage.clear();
  vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
    calls.push({ url: u, method: i?.method ?? "GET" });
    if (u === "/api/ops/chat/clear") { served = []; return new Response(JSON.stringify({ conversation_id: "owner-x", messages: [] })); }
    if (i?.method === "POST") return new Response(JSON.stringify({ message: {} }), { status: 202 });
    return new Response(JSON.stringify({ messages: served }));
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const panel = async (initial: ChatMessage[]) => {
  const { ChatPanel } = await import("@/components/ops/chat-panel");
  return render(<ChatPanel configured initial={initial} />);
};
const items = () => screen.getByRole("list", { name: "Messages" }).querySelectorAll(":scope > li");

describe("concierge chat collapse", () => {
  it("shows the newest 6 of 9, expands on click, and stays expanded on re-mount", async () => {
    const r = await panel(nine);
    expect(items()).toHaveLength(6);
    const btn = screen.getByRole("button", { name: "Show earlier (3)" });
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(items()).toHaveLength(9);
    expect(screen.getByRole("button", { name: "Hide earlier" }).getAttribute("aria-expanded")).toBe("true");
    r.unmount();
    await panel(nine);
    expect(items()).toHaveLength(9);
  });

  it("has no toggle with 6 or fewer messages", async () => {
    await panel(nine.slice(0, 6));
    expect(screen.queryByRole("button", { name: /earlier/ })).toBeNull();
  });

  it("clamps a 30-line reply with Show more / Show less; a short reply has no toggle", async () => {
    const long = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    await panel([msg(1, long), msg(2)]);
    const more = screen.getByRole("button", { name: "Show more" });
    expect(screen.getAllByRole("button", { name: /Show (more|less)/ })).toHaveLength(1);
    expect(screen.getByText(/line 29/)).toBeTruthy();
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "Show less" }).getAttribute("aria-expanded")).toBe("true");
  });
});

describe("concierge Clear chat", () => {
  it("Cancel sends nothing and returns focus to Clear chat", async () => {
    await panel(nine);
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    expect(screen.getByText(/Start a fresh conversation\?/)).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Clear" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByText(/Start a fresh conversation\?/)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Clear chat" })));
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("Escape cancels the confirm", async () => {
    await panel(nine);
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    fireEvent.keyDown(screen.getByRole("button", { name: "Clear" }), { key: "Escape" });
    expect(screen.queryByText(/Start a fresh conversation\?/)).toBeNull();
  });

  it("Clear sends one request, empties the list, announces it, and the next send posts normally", async () => {
    await panel(nine);
    fireEvent.click(screen.getByRole("button", { name: "Clear chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(items()).toHaveLength(0));
    expect(screen.getByRole("status", { hidden: true, name: "" }).textContent).toBe("Chat cleared");
    expect(calls.filter((c) => c.url === "/api/ops/chat/clear")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText("Message to the concierge"), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(calls.some((c) => c.url === "/api/ops/chat" && c.method === "POST")).toBe(true));
  });
});
