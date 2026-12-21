// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sp = vi.hoisted(() => ({ speak: vi.fn(async () => true), setEnabled: vi.fn(), enabled: true }));
vi.mock("@/components/work-mode/use-speech", () => ({ useSpeech: () => sp, playSpeech: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode/concierge", useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

const page = vi.hoisted(() => ({ cookies: {} as Record<string, string> }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (n: string) => (n in page.cookies ? { name: n, value: page.cookies[n] } : undefined) }) }));
vi.mock("@/lib/auth/session", () => ({ requireUser: async () => ({ id: "owner", email: "x@x.test", name: null, picture: null }) }));

import ConciergePage from "@/app/(work-mode)/ops/work-mode/concierge/page";
import { ConciergePane } from "@/components/work-mode/concierge-pane";
import { WorkShell } from "@/components/work-mode/shell";
import { toSpoken } from "@/lib/ops/spoken";

const REPLY = "## Retried\nI retried the audit job `3f9a2b1c` and it is building now. It needs nothing from you. See https://x.test/1. More detail follows here.";
type Call = { url: string; method: string; body: unknown };
let calls: Call[] = [];
const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  localStorage.clear();
  calls = [];
  sp.speak.mockClear();
  sp.setEnabled.mockClear();
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push({ url: u, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (method === "POST" && /\/messages$/.test(u)) return ok({ seq: 20, lane: "hub", terminal: 1, role: "owner", kind: "text", body: JSON.parse(String(init!.body)), created_at: "2026-12-19T00:00:00Z" }, 201);
    if (u.startsWith("/api/ops/console/hub?after=20")) {
      return ok({ console: { lane: "hub", terminal: 1, state: "idle" }, messages: [
        { seq: 20, lane: "hub", terminal: 1, role: "owner", kind: "text", body: { text: "retry the audit job", via: "concierge" }, created_at: "2026-12-19T00:00:00Z" },
        { seq: 21, lane: "hub", terminal: 1, role: "console", kind: "tool", body: { name: "Bash" }, created_at: "2026-12-19T00:00:01Z" },
        { seq: 22, lane: "hub", terminal: 1, role: "console", kind: "text", body: { text: REPLY }, created_at: "2026-12-19T00:00:02Z" },
      ] });
    }
    if (u.startsWith("/api/ops/concierge/status")) return ok({ spoken: "Nothing is running. In work, 2 jobs blocked: waiting for answers.", details: [{ lane: "work", running: [], blockers: [{ id: "j1", title: "Fix login", href: "/ops/work-mode/job/j1", reason: "needs_answers" }], projects: [] }] });
    return ok({ error: "not_found" }, 404);
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const send = (text: string) => {
  fireEvent.change(screen.getByLabelText("Message to the Concierge"), { target: { value: text } });
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
};

describe("ConciergePane", () => {
  it("speaks the turn's last reply when the turn ends on a later poll with no new text", async () => {
    let n = 0;
    const base = fetch as unknown as (u: string, init?: RequestInit) => Promise<Response>;
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      if (!u.startsWith("/api/ops/console/hub?after=")) return base(u, init);
      calls.push({ url: u, method: "GET", body: undefined });
      n++;
      return n === 1
        ? ok({ console: { state: "running" }, messages: [{ seq: 22, lane: "hub", terminal: 1, role: "console", kind: "text", body: { text: "Retried it." }, created_at: "2026-12-19T00:00:02Z" }] })
        : ok({ console: { state: "idle" }, messages: [] });
    }));
    render(<ConciergePane lane="hub" />);
    send("retry the audit job");
    await waitFor(() => expect(sp.speak).toHaveBeenCalledWith("Hub: Retried it."), { timeout: 4000 });
    expect(n).toBe(2);
  });

  it("stops polling and says so after repeated poll failures, and keeps a failed send's text in the box", async () => {
    let gets = 0;
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      if (init?.method === "POST") return u.includes("/work/") ? ok({ error: "hub_unavailable" }, 503) : ok({ seq: 5 }, 201);
      gets++;
      return ok({ error: "hub_unavailable" }, 503);
    }));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      render(<ConciergePane lane="hub" />);
      send("retry it");
      await vi.advanceTimersByTimeAsync(120_000);
      await waitFor(() => expect(sp.speak).toHaveBeenCalledWith(expect.stringMatching(/^Hub: .*could not be read/)));
      const after = gets;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(gets).toBe(after);
      send("switch to work and retry it");
      await waitFor(() => expect((screen.getByLabelText("Message to the Concierge") as HTMLTextAreaElement).value).toBe("switch to work and retry it"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("routes 'switch to hub and ...' to the hub console only, then shows and speaks the hub reply", async () => {
    render(<ConciergePane lane="work" />);
    send("switch to hub and retry the audit job");
    await waitFor(() => expect(sp.speak).toHaveBeenCalledWith(`Hub: ${toSpoken(REPLY)}`));
    const posts = calls.filter((c) => c.method === "POST");
    expect(posts).toEqual([{ url: "/api/ops/console/hub/messages", method: "POST", body: { text: "retry the audit job", via: "concierge" } }]);
    expect(calls.some((c) => /\/console\/(work|personal)/.test(c.url))).toBe(false);
    expect(screen.getByText(/I retried the audit job/)).toBeTruthy();
    expect(screen.getAllByText("hub console").length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem("wm_concierge_log")!).length).toBeGreaterThan(0);
  });

  it("answers 'what's blocked' from the status route with no console POST", async () => {
    render(<ConciergePane lane="work" />);
    send("what's blocked");
    await waitFor(() => expect(sp.speak).toHaveBeenCalledWith("Nothing is running. In work, 2 jobs blocked: waiting for answers."));
    expect(calls.filter((c) => c.method === "POST")).toEqual([]);
    expect(calls.some((c) => c.url.startsWith("/api/ops/concierge/status"))).toBe(true);
    expect(screen.getByRole("link", { name: /Fix login/ }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
  });

  it("a lane switch alone makes no hub call and is spoken; the toggle is a pressed button", async () => {
    render(<ConciergePane lane="work" />);
    send("switch to personal");
    await waitFor(() => expect(sp.speak).toHaveBeenCalledWith("Switched to personal."));
    expect(calls).toEqual([]);
    const toggle = screen.getByRole("button", { name: /speech/i });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(toggle);
    expect(sp.setEnabled).toHaveBeenCalledWith(false);
  });
});

describe("the Concierge as its own place (v3.92)", () => {
  const aside = () => within(document.querySelector("aside") as HTMLElement);

  it("the shell has a Concierge tab beside Personal, Work and Hub, and its link names no lane", () => {
    render(<WorkShell lane="work" board={{ lane: "work", repos: [], projects: [] }}><p>page</p></WorkShell>);
    const tabs = aside().getAllByRole("link", { name: "Concierge" });
    expect(tabs.map((t) => t.getAttribute("href"))).toEqual(["/ops/work-mode/concierge"]);
    expect(tabs[0].nextElementSibling).toBe(aside().getByRole("navigation", { name: "Lane" }));
    expect(tabs[0].getAttribute("aria-current")).toBeNull();
  });

  it("the page renders with no lane: its tab is current, no lane tab is, no hub call is made and the remembered lane stays", async () => {
    document.cookie = "wm_lane=personal; path=/";
    render(await ConciergePage());
    expect(screen.getByRole("heading", { name: /Concierge/ })).toBeTruthy();
    expect(document.querySelector("[data-wm-frame]")?.getAttribute("data-wm-lane")).toBe("concierge");
    expect(aside().getByRole("link", { name: "Concierge" }).getAttribute("aria-current")).toBe("page");
    const lanes = within(aside().getByRole("navigation", { name: "Lane" })).getAllByRole("link");
    expect(lanes.map((l) => l.getAttribute("aria-current"))).toEqual([null, null, null]);
    expect(aside().getAllByRole("link").filter((l) => l.getAttribute("href")!.includes("lane=concierge"))).toEqual([]);
    expect(aside().getByRole("link", { name: "Console" }).getAttribute("href")).toBe("/ops/work-mode/console");
    expect(aside().queryByRole("navigation", { name: "Projects" })).toBeNull();
    expect(calls).toEqual([]);
    expect(document.cookie).toContain("wm_lane=personal");
  });
});
