// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChatMessage } from "@/lib/ops/chat-shape";

const ID = "b".repeat(32);
class FakeXHR {
  static all: FakeXHR[] = [];
  upload = { onprogress: null };
  onload: (() => void) | null = null;
  onerror = null;
  status = 0;
  responseText = "";
  open() {}
  send() { FakeXHR.all.push(this); }
  abort() {}
}

let posts: Record<string, unknown>[] = [];
let served: ChatMessage[] = [];
beforeEach(() => {
  FakeXHR.all = [];
  posts = [];
  served = [];
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("fetch", async (u: string, i?: RequestInit) => {
    if (i?.method === "POST") {
      posts.push(JSON.parse(String(i.body)));
      return new Response(JSON.stringify({ message: {} }), { status: 202 });
    }
    return new Response(JSON.stringify({ messages: served }));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("concierge chat attachments", () => {
  it("sends an attachment-only message with its id and clears the chips", async () => {
    const { ChatPanel } = await import("@/components/ops/chat-panel");
    render(<ChatPanel configured initial={[]} />);
    const send = screen.getByRole("button", { name: "Send" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [new File(["%PDF-1"], "report.pdf", { type: "application/pdf" })] } });
    expect((screen.getByRole("button", { name: "Uploading…" }) as HTMLButtonElement).disabled).toBe(true);
    act(() => {
      const x = FakeXHR.all[0];
      x.status = 200;
      x.responseText = JSON.stringify({ id: ID, name: "report.pdf", size: 6, mime: "application/pdf" });
      x.onload?.();
    });
    expect(send.disabled).toBe(false);
    fireEvent.click(send);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ text: "", attachments: [ID] });
    await waitFor(() => expect(screen.queryByRole("list", { name: "Attachments" })).toBeNull());
  });

  it("shows a sent message's attachments as download links", async () => {
    const { ChatPanel } = await import("@/components/ops/chat-panel");
    const m: ChatMessage = { id: "m1", text: "", state: "sent", reply: "Got it", created_at: "", sent_at: "", last_error: null, attachments: [{ id: ID, name: "report.pdf", size: 1200, mime: "application/pdf" }] };
    render(<ChatPanel configured initial={[m]} />);
    const link = screen.getByRole("link", { name: /report\.pdf/ });
    expect(link.getAttribute("href")).toBe(`/api/attachments/${ID}`);
    expect(link.textContent).toContain("1 KB");
  });
});
