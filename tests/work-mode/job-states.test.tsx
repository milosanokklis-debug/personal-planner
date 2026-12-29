// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JobView } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));
import { JobPane } from "@/components/work-mode/job-pane";

const LONG = `Rate limits ${"for every endpoint and tenant ".repeat(12)}`.trim();
const JOB: JobView = {
  id: "j1", lane: "work", repo: "acme/api", title: "Rate limits", state: "needs_answers", prompt: "Add limits", brief: null, note: null,
  prUrls: [], priority: 2, lastActivity: null, step: null, progress: [], flags: [],
  questions: [{ id: "q1", text: "Per user or per IP?", asked_at: "2026-11-29T00:00:00Z", answer: null, answered_at: null, answered_by: null, audience: "owner" }],
  actions: { submit: false, approve: false, reject: false, cancel: false },
};

let fail = false;
beforeEach(() => {
  fail = false;
  vi.stubGlobal("fetch", vi.fn(async () => (fail ? Response.json({ error: "hub_unavailable" }, { status: 503 }) : Response.json(JOB))));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("job pane states", () => {
  it("empty: no progress and no questions each say so", () => {
    render(<JobPane initial={{ ...JOB, questions: [] }} />);
    expect(screen.getByText("No progress yet.")).toBeTruthy();
    const questions = screen.getByRole("heading", { level: 2, name: "Questions" }).parentElement!;
    expect(within(questions).getByText("No open questions.")).toBeTruthy();
    expect(within(questions).queryByRole("textbox")).toBeNull();
  });

  it("error: a failed answer shows an alert and keeps the typed answer", async () => {
    fail = true;
    render(<JobPane initial={JOB} />);
    const box = screen.getByRole("textbox", { name: /Answer: Per user/ });
    fireEvent.change(box, { target: { value: "Per user" } });
    fireEvent.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("The hub is unavailable."));
    expect((screen.getByRole("textbox", { name: /Answer: Per user/ }) as HTMLTextAreaElement).value).toBe("Per user");
  });

  it("long title: the heading clamps and carries the full title as its tooltip", () => {
    render(<JobPane initial={{ ...JOB, title: LONG }} />);
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.getAttribute("title")).toBe(LONG);
    expect(h1.className).toMatch(/line-clamp-/);
    expect(within(h1).getByText(LONG)).toBeTruthy();
  });
});
