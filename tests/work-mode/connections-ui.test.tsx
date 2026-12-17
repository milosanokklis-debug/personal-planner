// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { Connection } from "@ops-hub/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneBoard } from "@/lib/ops/work-mode-board";

const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/ops/work-mode", useRouter: () => nav, useSearchParams: () => new URLSearchParams() }));

import { ConnectionsPane } from "@/components/work-mode/connections-pane";
import { WorkShell } from "@/components/work-mode/shell";

const row = (over: Partial<Connection>): Connection => ({
  device_id: "d-1", device_name: "zeepo", lane: "personal", name: "claude.ai Figma", kind: "claude_ai_connector", state: "expired",
  detail: null, last_error: "needs authentication", checked_at: "2026-12-16T10:00:00Z", changed_at: "2026-12-16T09:00:00Z",
  fix: { text: "On zeepo, open claude.ai connectors and reconnect Figma", owner_only: true, url: "https://claude.ai/settings/connectors" },
  ...over,
});
const FIGMA = row({});
const GH = row({ device_id: "d-2", device_name: "work-pc", lane: "work", name: "github:milo", kind: "github", state: "connected", last_error: null,
  fix: { text: "On work-pc, run `gh auth login -h github.com` and sign in as milo", owner_only: true } });

let reqs: { url: string; method: string; body: unknown }[] = [];
beforeEach(() => {
  reqs = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    reqs.push({ url: u, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (u === "/api/ops/connections") return Response.json([FIGMA, GH]);
    if (u === "/api/ops/connections/test") return Response.json({ queued: ["zeepo"], skipped: [] });
    return Response.json({ ok: true, queued: true });
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Connections pane", () => {
  it("groups rows by lane then device; an expired claude.ai Figma row shows expired and the connectors link", () => {
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    const personal = screen.getByRole("region", { name: "personal" });
    expect(within(personal).getByRole("heading", { name: "zeepo" })).toBeTruthy();
    const figma = within(personal).getByRole("listitem");
    expect(figma.textContent).toContain("claude.ai Figma");
    expect(figma.textContent).toContain("expired");
    expect(figma.textContent).toContain("needs authentication");
    expect(within(figma).getByRole("link", { name: /reconnect Figma/ }).getAttribute("href")).toBe("https://claude.ai/settings/connectors");
    expect(within(figma).getByText(/checked/i)).toBeTruthy();
    const work = screen.getByRole("region", { name: "work" });
    expect(within(work).getByRole("listitem").textContent).toContain("gh auth login");
    expect(within(work).queryByRole("link")).toBeNull();
  });

  it("Re-test POSTs the row's {lane, device}", async () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test claude.ai Figma on zeepo" }));
    await waitFor(() => expect(reqs.some((r) => r.url === "/api/ops/connections/test")).toBe(true));
    expect(reqs.find((r) => r.url === "/api/ops/connections/test")).toEqual({ url: "/api/ops/connections/test", method: "POST", body: { lane: "personal", device: "d-1" } });
    expect((await screen.findByRole("status")).textContent).toContain("zeepo");
  });

  it("Ask me POSTs the row's helpmee", async () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Ask me about claude.ai Figma on zeepo" }));
    await waitFor(() => expect(reqs).toContainEqual({ url: "/api/ops/connections/helpmee", method: "POST", body: { device: "d-1", name: "claude.ai Figma" } }));
  });

  it("Re-test all POSTs once per lane shown", async () => {
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test all" }));
    await waitFor(() => expect(reqs.filter((r) => r.url === "/api/ops/connections/test").map((r) => r.body)).toEqual([{ lane: "personal" }, { lane: "work" }]));
  });

  it("two devices that share a name stay apart", () => {
    render(<ConnectionsPane initial={[FIGMA, row({ device_id: "d-9" })]} isOwner />);
    expect(within(screen.getByRole("region", { name: "personal" })).getAllByRole("heading", { name: "zeepo" })).toHaveLength(2);
  });

  it("Re-test all goes on to the next lane after a refusal and shows both", async () => {
    vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      reqs.push({ url: u, method: init?.method ?? "GET", body });
      if (body?.lane === "personal") return Response.json({ error: "unavailable" }, { status: 503 });
      return Response.json({ queued: ["work-pc"], skipped: [] });
    }));
    render(<ConnectionsPane initial={[FIGMA, GH]} isOwner />);
    fireEvent.click(screen.getByRole("button", { name: "Re-test all" }));
    expect((await screen.findByRole("alert")).textContent).toContain("work-pc");
    expect(reqs.filter((r) => r.url === "/api/ops/connections/test")).toHaveLength(2);
  });

  it("a non-owner gets no buttons", () => {
    render(<ConnectionsPane initial={[FIGMA]} isOwner={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("refreshes every 60 s while the tab is visible, not while it is hidden", async () => {
    vi.useFakeTimers();
    let hidden = false;
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
    render(<ConnectionsPane initial={[FIGMA]} isOwner />);
    await act(async () => { await vi.advanceTimersByTimeAsync(59_000); });
    expect(reqs).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    expect(reqs).toEqual([{ url: "/api/ops/connections", method: "GET", body: undefined }]);
    expect(screen.getByRole("region", { name: "work" })).toBeTruthy();
    hidden = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(180_000); });
    expect(reqs).toHaveLength(1);
  });
});

describe("Connections rail link", () => {
  it("shows in every lane beside Agents (and Hub repos on the hub lane)", () => {
    for (const lane of ["personal", "work", "hub"] as const) {
      const board: LaneBoard = { lane, repos: [], projects: [] };
      render(<WorkShell lane={lane} board={board} activeView="connections"><p>page</p></WorkShell>);
      const link = screen.getAllByRole("link", { name: "Connections" })[0];
      expect(link.getAttribute("href")).toBe(`/ops/work-mode/connections?lane=${lane}`);
      expect(link.getAttribute("aria-current")).toBe("page");
      expect(screen.getAllByRole("link", { name: "Agents" }).length).toBeGreaterThan(0);
      if (lane === "hub") expect(screen.getAllByRole("link", { name: "Hub repos" }).length).toBeGreaterThan(0);
      cleanup();
    }
  });
});
