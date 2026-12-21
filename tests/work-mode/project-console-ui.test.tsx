// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "@ops-hub/client";

vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
import { ProjectPane } from "@/components/work-mode/project-pane";

const PROJECT: Project = {
  id: "proj-2", lane: "work", title: "Billing", proposal: "Move invoices.", doc: "# Plan", doc_version: 1, drive: "plan", state: "active",
  repos: ["acme/api"], idempotency_key: "k", created_by: "person:owner", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-01T00:00:00Z",
  sections: [], estimate: null, jobs: [], changes: [],
  usage: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 }, usage_manual: { runs: 0, cost_usd: 0, input_tokens: 0, output_tokens: 0 },
};
const PAGE = { project: PROJECT, cap: 50, share: { pct: 0, cap: 50, over: false, text: "", until: null }, schedules: [] };
const TERMINAL = { lane: "work", terminal: 7, name: "Billing", project_id: "proj-2", state: "idle", session_id: null, reset_at: null, status: null, last_seq: 0, pending: { owner: false, events: 0 }, turn: null };

let calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
let consoleReply: { status: number; body: unknown };

beforeEach(() => {
  calls = [];
  consoleReply = { status: 200, body: TERMINAL };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
    if (url === "/api/ops/projects/proj-2/console") {
      return method === "POST" ? Response.json(TERMINAL, { status: 201 }) : Response.json(consoleReply.body, { status: consoleReply.status });
    }
    if (url.startsWith("/api/ops/console/work/messages")) {
      return method === "POST"
        ? Response.json({ seq: 1, lane: "work", role: "owner", kind: "text", body: { text: "hi" }, created_at: "2026-11-01T00:00:00Z" }, { status: 201 })
        : Response.json([]);
    }
    if (url.startsWith("/api/ops/console/work")) return Response.json({ console: TERMINAL, messages: [] });
    return Response.json(PROJECT);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const box = () => screen.findByRole("textbox", { name: /project console/i });

describe("project console on the project page (hub v3.76)", () => {
  it("shows terminal 7's composer above the sections and sends to that terminal", async () => {
    render(<ProjectPane initial={PAGE} />);
    const text = await box();
    const sections = screen.getByRole("button", { name: /Sections/ });
    expect(text.compareDocumentPosition(sections) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(text, { target: { value: "what is left?" } });
    fireEvent.keyDown(text, { key: "Enter" });
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/work/messages?terminal=7")).toBe(true));
    expect(calls.find((c) => c.method === "POST" && c.url.startsWith("/api/ops/console/work/messages"))!.body).toEqual({ text: "what is left?" });
  });

  it("a started project console has an Expand button that goes fullscreen", async () => {
    render(<ProjectPane initial={PAGE} />);
    await box();
    fireEvent.click(screen.getByRole("button", { name: /^Expand .* to fullscreen$/ }));
    expect(screen.getByRole("button", { name: /^Collapse / }).getAttribute("aria-pressed")).toBe("true");
  });

  it("with no console yet, the first message opens it and goes to its terminal", async () => {
    consoleReply = { status: 404, body: { error: "no_console" } };
    render(<ProjectPane initial={PAGE} />);
    const text = await box();
    fireEvent.change(text, { target: { value: "start" } });
    fireEvent.keyDown(text, { key: "Enter" });
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url === "/api/ops/console/work/messages?terminal=7")).toBe(true));
    const opened = calls.findIndex((c) => c.method === "POST" && c.url === "/api/ops/projects/proj-2/console");
    const sent = calls.findIndex((c) => c.method === "POST" && c.url === "/api/ops/console/work/messages?terminal=7");
    expect(opened).toBeGreaterThanOrEqual(0);
    expect(opened).toBeLessThan(sent);
  });

  it("on a hub without project consoles (404 not_found) it shows nothing", async () => {
    consoleReply = { status: 404, body: { error: "not_found" } };
    render(<ProjectPane initial={PAGE} />);
    await waitFor(() => expect(calls.some((c) => c.url === "/api/ops/projects/proj-2/console")).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("textbox", { name: /project console/i })).toBeNull();
  });

  it("a failed console load says so instead of hiding it", async () => {
    consoleReply = { status: 500, body: { error: "hub_error" } };
    render(<ProjectPane initial={PAGE} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/project console could not load/i);
  });
});

describe("workspace page (hub v3.76)", () => {
  const WS: Project = {
    ...PROJECT, kind: "workspace", title: "Trip research", repos: [],
    changes: [{ seq: 1, kind: "note", section_key: null, job_id: null, text: "Doc: https://docs.google.com/d/1 done", actor: "device:pc", created_at: "2026-11-02T00:00:00Z" }],
  };

  it("opens on the console, then jobs and log; no sections, Start or drive controls", async () => {
    render(<ProjectPane initial={{ ...PAGE, project: WS }} />);
    const text = await box();
    const jobs = screen.getByRole("button", { name: /Project jobs/ });
    expect(text.compareDocumentPosition(jobs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sections/ })).toBeNull();
    expect(screen.queryByRole("group", { name: "Project controls" })).toBeNull();
    expect(screen.queryByText("PLAN")).toBeNull();
    const link = screen.getByRole("link", { name: /https:\/\/docs\.google\.com\/d\/1/ });
    expect(link.getAttribute("href")).toBe("https://docs.google.com/d/1");
    expect(link.getAttribute("rel")).toContain("noopener");
  });
});
