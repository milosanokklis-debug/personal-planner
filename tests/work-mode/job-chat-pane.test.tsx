// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Job, JobChatMessage } from "@ops-hub/client";
import { planView, type JobView } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { JobChatPane } from "@/components/work-mode/job-chat-pane";
import { JobPane } from "@/components/work-mode/job-pane";

const chat = (seq: number, over: Partial<JobChatMessage>): JobChatMessage => ({
  seq, job_id: "j1", role: "qualifier", kind: "text", body: { text: `m${seq}` }, actor: null, created_at: "2026-11-29T00:00:00Z", ...over,
});
const TWO = [chat(1, { role: "owner", body: { text: "Plan a search page" } }), chat(2, { body: { text: "Titles only, or bodies too?" } })];
const JOB: JobView = {
  id: "j1", lane: "work", repo: "acme/web", title: "Search", state: "needs_answers", prompt: "Search", brief: null, note: null, prUrls: [], priority: 2,
  lastActivity: null, step: null, progress: [], flags: [], questions: [], actions: { submit: false, approve: false, reject: false, cancel: true },
};
const plan = (over: Partial<NonNullable<JobView["plan"]>> = {}): JobView["plan"] => ({
  drive: "plan", canChat: true, canChangeDrive: true, ...over,
});

type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
let reply: (url: string, method: string) => unknown;

beforeEach(() => {
  localStorage.clear();
  calls = [];
  reply = (u, m) => (m === "GET" && u.includes("/chat") ? (u.includes("after=") ? [] : TWO) : {});
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: String(u), method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(reply(String(u), method)), { status: method === "POST" && String(u).endsWith("/chat") ? 201 : 200 });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("JobChatPane", () => {
  it("keeps the default Transcript and Composer typography", async () => {
    render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    const log = screen.getByRole("log", { name: "Qualifier chat" });
    expect((await within(log).findByText("Titles only, or bodies too?")).className).toContain("text-body");
    expect(screen.getByRole("textbox", { name: "Message to the Qualifier" }).className).toContain("font-wm-mono");
  });

  it("'back to concierge' opens the Concierge and is not sent to the Qualifier", async () => {
    render(<JobChatPane jobId="j1" state="awaiting_approval" canChat />);
    const box = screen.getByRole("textbox", { name: "Message to the Qualifier" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Back to concierge." } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/ops/work-mode/concierge"));
    expect(calls.some((c) => c.method === "POST")).toBe(false);
    expect(box.value).toBe("");
  });

  it("needs_answers with two messages: both show and the composer is enabled", async () => {
    render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    const log = screen.getByRole("log", { name: "Qualifier chat" });
    await within(log).findByText("Plan a search page");
    expect(within(log).getByText("Titles only, or bodies too?")).toBeTruthy();
    const box = screen.getByRole("textbox", { name: "Message to the Qualifier" }) as HTMLTextAreaElement;
    expect(box.disabled).toBe(false);
    fireEvent.change(box, { target: { value: "Bodies too" } });
    reply = (u, m) => (m === "POST" ? chat(3, { role: "owner", body: { text: "Bodies too" } }) : []);
    fireEvent.keyDown(box, { key: "Enter" });
    await within(log).findByText("Bodies too");
    expect(calls).toContainEqual({ url: "/api/ops/jobs/j1/chat", method: "POST", body: { text: "Bodies too" } });
  });

  it("Expand makes the same section fullscreen, keeps the draft and still sends", async () => {
    const { container } = render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    const log = screen.getByRole("log", { name: "Qualifier chat" });
    await within(log).findByText("Plan a search page");
    const box = screen.getByRole("textbox", { name: "Message to the Qualifier" }) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: "Bodies too" } });
    const section = container.querySelector("section")!;
    fireEvent.click(screen.getByRole("button", { name: "Expand Qualifier chat to fullscreen" }));
    expect(section.className).toContain("fixed");
    expect(screen.getByRole("textbox", { name: "Message to the Qualifier" })).toBe(box);
    expect(box.value).toBe("Bodies too");
    reply = (u, m) => (m === "POST" ? chat(3, { role: "owner", body: { text: "Bodies too" } }) : []);
    fireEvent.keyDown(box, { key: "Enter" });
    await within(log).findByText("Bodies too");
    expect(calls).toContainEqual({ url: "/api/ops/jobs/j1/chat", method: "POST", body: { text: "Bodies too" } });
  });

  it("after a send it keeps polling about every 2 s while the Qualifier answers", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
      await screen.findByText("Plan a search page");
      const box = screen.getByRole("textbox", { name: "Message to the Qualifier" });
      fireEvent.change(box, { target: { value: "Bodies too" } });
      reply = (u, m) => (m === "POST" ? chat(3, { role: "owner", body: { text: "Bodies too" } }) : []);
      fireEvent.keyDown(box, { key: "Enter" });
      await screen.findByText("Bodies too");
      const polls = () => calls.filter((c) => c.method === "GET" && c.url.includes("after=")).length;
      const before = polls();
      await vi.advanceTimersByTimeAsync(2_500);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(polls() - before).toBeGreaterThanOrEqual(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("approved: the composer is disabled and the transcript stays readable", async () => {
    render(<JobChatPane jobId="j1" state="approved" canChat={false} />);
    await screen.findByText("Plan a search page");
    expect((screen.getByRole("textbox", { name: "Message to the Qualifier" }) as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Send" }).hasAttribute("disabled")).toBe(true);
  });

  it("renders a body as text, never as markup", async () => {
    reply = (u, m) => (m === "GET" && !u.includes("after=") ? [chat(1, { body: { text: "<b>bold</b>" } })] : []);
    const { container } = render(<JobChatPane jobId="j1" state="qualifying" canChat />);
    await screen.findByText("<b>bold</b>");
    expect(container.querySelector("b")).toBeNull();
  });
});

describe("JobPane drive", () => {
  it("a PLAN job shows the chat and the Plan/Auto toggle; switching posts the drive", async () => {
    reply = (u, m) => (m === "GET" ? TWO : { ...JOB, plan: plan({ drive: "auto", canChat: false }) });
    render(<JobPane initial={{ ...JOB, plan: plan() }} />);
    expect(screen.getByRole("log", { name: "Qualifier chat" })).toBeTruthy();
    const drive = screen.getByRole("group", { name: "Drive" });
    expect((within(drive).getByRole("radio", { name: /Plan/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(drive).getByRole("radio", { name: /Auto/ }));
    await waitFor(() => expect(calls).toContainEqual({ url: "/api/ops/jobs/j1/drive", method: "POST", body: { drive: "auto" } }));
  });

  it("AC-5 a PLAN job in review shows no Allow merge and no Merge allowed, even with merge_allowed_at set", () => {
    const view = planView({ drive: "plan", state: "review", merge_allowed_at: "2026-12-01T00:00:00Z", merge_allowed_by: "person:owner" } as Job);
    render(<JobPane initial={{ ...JOB, state: "review", plan: view }} />);
    expect(screen.queryByRole("button", { name: "Allow merge" })).toBeNull();
    expect(screen.queryByText(/Merge allowed/)).toBeNull();
  });

  it("an AUTO job has no chat; a job without a drive has no chat, toggle or Allow merge", () => {
    const { unmount } = render(<JobPane initial={{ ...JOB, plan: plan({ drive: "auto", canChat: false }) }} />);
    expect(screen.queryByRole("log", { name: "Qualifier chat" })).toBeNull();
    expect(screen.getByRole("group", { name: "Drive" })).toBeTruthy();
    unmount();
    render(<JobPane initial={{ ...JOB, state: "review" }} />);
    expect(screen.queryByRole("log", { name: "Qualifier chat" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Drive" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow merge" })).toBeNull();
  });
});

describe("JobChatPane draft", () => {
  const box = () => (screen.getByRole("textbox", { name: "Message to the Qualifier" }) as HTMLTextAreaElement);

  it("restores text per job and removes it after a send", async () => {
    const a = render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    fireEvent.change(box(), { target: { value: "for job a" } });
    a.unmount();
    const again = render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    expect(box().value).toBe("for job a");
    again.unmount();
    const b = render(<JobChatPane jobId="j2" state="needs_answers" canChat />);
    expect(box().value).toBe("");
    b.unmount();
    render(<JobChatPane jobId="j1" state="needs_answers" canChat />);
    reply = (u, m) => (m === "POST" ? chat(3, { role: "owner", body: { text: "for job a" } }) : []);
    fireEvent.keyDown(box(), { key: "Enter" });
    await waitFor(() => expect(box().value).toBe(""));
    cleanup();
    expect(localStorage.getItem("wm-draft:job-chat:j1")).toBeNull();
  });
});
