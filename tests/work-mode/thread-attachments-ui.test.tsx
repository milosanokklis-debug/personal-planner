// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ID = "c".repeat(32);
class FakeXHR {
  static all: FakeXHR[] = [];
  upload = { onprogress: null };
  onload: (() => void) | null = null;
  onerror = null;
  status = 0;
  responseText = "";
  body: FormData | null = null;
  open() {}
  send(b: FormData) { this.body = b; FakeXHR.all.push(this); }
  abort() {}
}
let posts: Record<string, unknown>[] = [];
beforeEach(() => {
  FakeXHR.all = [];
  posts = [];
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("fetch", async (_u: string, i?: RequestInit) => {
    if (i?.method === "POST") posts.push(JSON.parse(String(i.body)));
    return new Response(JSON.stringify({ messages: [] }));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("work mode thread composer", () => {
  it("uploads for the thread's project and sends the ids with the message", async () => {
    const { Thread } = await import("@/components/work-mode/thread");
    render(<Thread lane="work" project="owner/a" configured />);
    fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [new File(["x"], "plan.md")] } });
    const x = FakeXHR.all[0];
    expect([x.body?.get("scope"), x.body?.get("project")]).toEqual(["project", "owner/a"]);
    act(() => {
      x.status = 200;
      x.responseText = JSON.stringify({ id: ID, name: "plan.md", size: 1, mime: "text/markdown" });
      x.onload?.();
    });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ text: "", lane: "work", project: "owner/a", attachments: [ID] });
    expect(screen.getByRole("link", { name: /plan\.md/ }).getAttribute("href")).toBe(`/api/attachments/${ID}`);
  });
});
