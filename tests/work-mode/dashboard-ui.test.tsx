// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LaneDashboard } from "@/lib/ops/work-mode-dashboard";
import type { ConsoleSnapshot } from "@/lib/ops/console";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { ConsolePane } from "@/components/work-mode/console-pane";
import { DashboardPane } from "@/components/work-mode/dashboard-pane";

const STATS: LaneDashboard["stats"] = {
  total: 6, open: 4, needsYou: 2, running: 1, review: 1, helpmee: 1, devops: 0,
  passRate: { rate: 0.5, passed: 1, total: 2 }, buildTimeMs: 90 * 60_000, last7: { done: 1, failed: 1, prs: 2 },
};
const DASH: LaneDashboard = {
  lane: "work",
  stats: STATS,
  repos: [
    { repo: "acme/api", status: "needs_you", jobs: 3, open: 2, openQuestions: 2, lastActivity: "2026-11-29T00:00:00Z",
      byState: [{ state: "needs_answers", count: 1 }, { state: "building", count: 2 }] },
    { repo: "acme/web", status: "needs_you", jobs: 1, open: 1, openQuestions: 0, lastActivity: null, byState: [{ state: "awaiting_approval", count: 1 }] },
  ],
  needsYou: [
    { id: "j9", title: "Fix CI", repo: "acme/api", state: "review", reasons: ["HELPMEE"], action: "Help", lastActivity: null },
    { id: "j3", title: "Dark mode", repo: "acme/web", state: "awaiting_approval", reasons: ["awaiting approval"], action: "Approve or reject", lastActivity: null },
    { id: "j1", title: "Rate limits", repo: "acme/api", state: "needs_answers", reasons: ["needs answers", "2 open questions"], action: "Answer", lastActivity: null },
  ],
};
const SNAP: ConsoleSnapshot = {
  console: { lane: "work", state: "idle", session_id: "s", reset_at: null, status: null, last_seq: 1, pending: { owner: false, events: 0 }, turn: null },
  messages: [{ seq: 1, lane: "work", role: "console", kind: "text", body: { text: "hello" }, created_at: "2026-11-29T00:00:00Z" }],
};

let urls: string[] = [];
beforeEach(() => {
  urls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string) => {
    urls.push(String(u));
    const body = String(u).endsWith("/dashboard") ? { ...DASH, needsYou: [] } : SNAP;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const renderDash = (initial: LaneDashboard | null, error?: string) =>
  render(
    <DashboardPane lane="work" initial={initial} error={error}>
      <ConsolePane lane="work" initial={SNAP} embedded />
    </DashboardPane>,
  );

describe("lane dashboard", () => {
  it("has its heading and named sections, with the console embedded below", () => {
    renderDash(DASH);
    expect(screen.getByRole("heading", { level: 1, name: /work dashboard/ })).toBeTruthy();
    for (const name of ["Lane statistics", "Needs you", "Repos overview"]) expect(screen.getByRole("region", { name })).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 2, name: /work console/ })).toBeTruthy();
  });

  it("shows the lane totals", () => {
    renderDash(DASH);
    const stats = screen.getByRole("region", { name: "Lane statistics" });
    const tile = (label: string) => within(stats).getByText(label).closest("div")!;
    expect(within(tile("Open jobs")).getByText("4")).toBeTruthy();
    expect(within(tile("Needs you")).getByText("2")).toBeTruthy();
    expect(within(tile("PR pass rate")).getByText("50%")).toBeTruthy();
    expect(within(tile("Build time")).getByText("1h 30m")).toBeTruthy();
  });

  it("each job that needs you has its reasons and a link to act on its job page", () => {
    renderDash(DASH);
    const list = screen.getByRole("region", { name: "Needs you" });
    const items = within(list).getAllByRole("listitem").filter((li) => li.parentElement?.closest("li") === null);
    expect(items.map((li) => within(li).getByRole("link").getAttribute("aria-label"))).toEqual(["Help: Fix CI", "Approve or reject: Dark mode", "Answer: Rate limits"]);
    expect(items.map((li) => within(li).getByRole("link").textContent)).toEqual(["Help", "Approve or reject", "Answer"]);
    expect(within(list).getByRole("link", { name: "Approve or reject: Dark mode" }).getAttribute("href")).toBe("/ops/work-mode/job/j3");
    expect(within(list).getByRole("link", { name: "Answer: Rate limits" }).getAttribute("href")).toBe("/ops/work-mode/job/j1");
    expect(within(list).getByText("HELPMEE")).toBeTruthy();
    expect(within(list).getByText("2 open questions")).toBeTruthy();
  });

  it("each active repo links to its repo page and shows its job counts by state", () => {
    renderDash(DASH);
    const repos = screen.getByRole("region", { name: "Repos overview" });
    expect(within(repos).getByRole("link", { name: "acme/api" }).getAttribute("href")).toBe("/ops/work-mode/repo/acme~api?lane=work");
    expect(within(repos).getByRole("link", { name: "acme/web" }).getAttribute("href")).toBe("/ops/work-mode/repo/acme~web?lane=work");
    const api = within(repos).getByRole("link", { name: "acme/api" }).closest("li")!;
    expect(within(api).getByText("building").parentElement!.textContent).toBe("building2");
    expect(within(api).getByText("needs answers").parentElement!.textContent).toBe("needs answers1");
    expect(within(api).getByText("2 open questions")).toBeTruthy();
    expect(within(api).getByText(/^2 open · 3 jobs/)).toBeTruthy();
  });

  it("the embedded console has its log, composer and a link to the full console", () => {
    renderDash(DASH);
    const log = screen.getByRole("log", { name: "Console transcript" });
    expect(within(log).getByText("hello")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message to the work console" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open full console" }).getAttribute("href")).toBe("/ops/work-mode/console?lane=work");
  });

  it("an empty lane says nothing needs you", () => {
    renderDash({ lane: "work", stats: { ...STATS, total: 0, open: 0, needsYou: 0 }, repos: [], needsYou: [] });
    expect(within(screen.getByRole("region", { name: "Needs you" })).getByText(/Nothing needs you/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Repos overview" })).getByText(/No active repos/)).toBeTruthy();
  });

  it("a hub failure shows its text in the stats, and the console still renders", () => {
    renderDash(null, "The hub is unavailable.");
    expect(within(screen.getByRole("region", { name: "Lane statistics" })).getByText("The hub is unavailable.")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message to the work console" })).toBeTruthy();
  });

  it("refreshes from the lane's dashboard route while the page is visible", async () => {
    vi.useFakeTimers();
    renderDash(DASH);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(urls).toContain("/api/ops/console/work/dashboard");
    expect(within(screen.getByRole("region", { name: "Needs you" })).getByText(/Nothing needs you/)).toBeTruthy();
  });

  it("the full console keeps its h1 and has no link to itself", () => {
    render(<ConsolePane lane="work" initial={SNAP} />);
    expect(screen.getByRole("heading", { level: 1, name: /work console/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open full console" })).toBeNull();
  });
});
