// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Image references on the new-job form and the job chat: paste or drop an image, it uploads, the POST carries its id.
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { JobChatPane } from "@/components/work-mode/job-chat-pane";
import { NewJobForm } from "@/components/work-mode/new-job-form";

class FakeXHR {
  static all: FakeXHR[] = [];
  upload = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = "";
  body: FormData | null = null;
  open() {}
  send(b: FormData) { this.body = b; FakeXHR.all.push(this); }
  abort() {}
}
const ID = "b".repeat(32);
const posts: { url: string; body: Record<string, unknown> }[] = [];
beforeEach(() => {
  localStorage.clear();
  FakeXHR.all = [];
  posts.length = 0;
  vi.stubGlobal("XMLHttpRequest", FakeXHR);
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push({ url: String(u), body: JSON.parse(String(init.body)) });
    const body = init?.method === "POST" ? { id: "j9", seq: 1, job_id: "j1", role: "owner", kind: "text", body: { text: "x" }, created_at: "2026-12-01T00:00:00Z" } : [];
    return new Response(JSON.stringify(body), { status: init?.method === "POST" ? 201 : 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const image = (name = "mock.png") => new File(["x"], name, { type: "image/png" });
const paste = (el: HTMLElement, f: File) => fireEvent.paste(el, { clipboardData: { files: [f], types: ["Files"] } });
const uploaded = () => act(() => {
  const x = FakeXHR.all.at(-1)!;
  x.status = 200;
  x.responseText = JSON.stringify({ id: ID, name: "mock.png", size: 1, mime: "image/png" });
  x.onload?.();
});

describe("new-job form image references", () => {
  it("a pasted image uploads and the POST body has attachments: [id]", async () => {
    render(<NewJobForm lane="hub" repos={[]} />);
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "T" } });
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "D" } });
    paste(screen.getByLabelText("Description"), image());
    expect(FakeXHR.all).toHaveLength(1);
    expect(FakeXHR.all[0].body?.get("scope")).toBe("console");
    uploaded();
    expect(screen.getByText("mock.png")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /create draft/i }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ url: "/api/ops/coding", body: { title: "T", attachments: [ID] } });
  });

  it("a dropped PDF is refused with the images-only message and not uploaded; the input takes image/*", () => {
    render(<NewJobForm lane="hub" repos={[]} />);
    fireEvent.drop(screen.getByLabelText("Description"), { dataTransfer: { files: [new File(["%PDF-"], "spec.pdf", { type: "application/pdf" })], types: ["Files"] } });
    expect(screen.getByRole("alert").textContent).toMatch(/Only images \(PNG, JPG, GIF, WebP\) can be attached to a job/);
    expect(FakeXHR.all).toHaveLength(0);
    expect(screen.getByTestId("attachment-input").getAttribute("accept")).toBe("image/*");
  });
});

describe("job chat image references", () => {
  it("the composer sends {text, attachments} and refuses a non-image", async () => {
    render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    const box = screen.getByRole("textbox", { name: "Message to the Qualifier" });
    expect(screen.getByTestId("attachment-input").getAttribute("accept")).toBe("image/*");
    fireEvent.drop(box, { dataTransfer: { files: [new File(["x"], "notes.txt", { type: "text/plain" })], types: ["Files"] } });
    expect(FakeXHR.all).toHaveLength(0);
    paste(box, image());
    uploaded();
    fireEvent.change(box, { target: { value: "like this" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ url: "/api/ops/jobs/j1/chat", body: { text: "like this", attachments: [ID] } });
  });
});
