// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
// 14 days, today last; today's figures equal STATS.
const SERIES: LaneDashboard["series"] = Array.from({ length: 14 }, (_, i) => {
  const today = i === 13;
  return {
    day: `2026-11-${String(16 + i).padStart(2, "0")}`,
    open: today ? 4 : i % 3, needsYou: today ? 2 : 0, running: today ? 1 : 0, review: today ? 1 : 0,
    done: i % 2, failed: 0, prs: i % 4 === 0 ? 1 : 0, done7: today ? 1 : 0,
    passRate: i > 10 ? 0.5 : null, buildTimeMs: i > 10 ? 90 * 60_000 : null,
    byState: today ? { needs_answers: 1, building: 2, awaiting_approval: 1 } : {},
    repos: today ? { "acme/api": 2 } : i === 5 ? { "acme/web": 1 } : {},
  };
});
const DASH: LaneDashboard = {
  lane: "work",
  stats: STATS,
  series: SERIES,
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
  console: { lane: "work", terminal: 1, name: "Terminal 1", state: "idle", session_id: "s", reset_at: null, status: null, last_seq: 1, pending: { owner: false, events: 0 }, turn: null },
  messages: [{ seq: 1, lane: "work", terminal: 1, role: "console", kind: "text", body: { text: "hello" }, created_at: "2026-11-29T00:00:00Z" }],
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

  it("v3.58 the unset-repo group shows its label without a repo link", () => {
    const label = "repo: to be picked by the Qualifier";
    renderDash({ ...DASH, repos: [{ ...DASH.repos[0], repo: label }] });
    const repos = screen.getByRole("region", { name: "Repos overview" });
    expect(within(repos).getByText(label).closest("a")).toBeNull();
    expect(within(repos).queryAllByRole("link").filter((a) => a.getAttribute("href")?.includes("/repo/"))).toEqual([]);
  });

  it("the embedded console has its log, composer and a link to the full console", () => {
    renderDash(DASH);
    const log = screen.getByRole("log", { name: "Console transcript" });
    expect(within(log).getByText("hello")).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message to the work console" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open full console" }).getAttribute("href")).toBe("/ops/work-mode/console?lane=work");
  });

  it("an empty lane says nothing needs you", () => {
    renderDash({ lane: "work", stats: { ...STATS, total: 0, open: 0, needsYou: 0 }, repos: [], needsYou: [], series: [] });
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
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(urls).toContain("/api/ops/console/work/dashboard");
    expect(within(screen.getByRole("region", { name: "Needs you" })).getByText(/Nothing needs you/)).toBeTruthy();
  });

  it("the full console keeps its h1 and has no link to itself", () => {
    render(<ConsolePane lane="work" initial={SNAP} />);
    expect(screen.getByRole("heading", { level: 1, name: /work console/ })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Open full console" })).toBeNull();
  });

  // AC step 3: the ledger KPI strip and the chart regions.
  it("each KPI shows its value on a sparkline labelled with that KPI and today's value", () => {
    renderDash(DASH);
    const stats = screen.getByRole("region", { name: "Lane statistics" });
    const kpis: [string, string, RegExp][] = [
      ["Open jobs", "4", /today 4/], ["Needs you", "2", /today 2/], ["Running", "1", /today 1/], ["Review", "1", /today 1/],
      ["PR pass rate", "50%", /today 50%/], ["Build time", "1h 30m", /today 1h 30m/], ["Done 7d", "1", /today 1/],
    ];
    for (const [label, value, today] of kpis) {
      const tile = within(stats).getByText(label).closest("div")!;
      expect(within(tile).getByText(value)).toBeTruthy();
      const spark = within(tile).getByRole("img", { name: new RegExp(`^${label}`) });
      expect(spark.getAttribute("aria-label")).toMatch(today);
      expect(spark.querySelectorAll("[data-today]")).toHaveLength(1);
    }
  });

  it("has jobs over time, jobs by state, repo activity and needs-you regions, with the numbers in their labels", () => {
    renderDash(DASH);
    for (const name of ["Jobs over time", "Jobs by state", "Repos overview", "Needs you"]) expect(screen.getByRole("region", { name })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Jobs over time" })).getAllByRole("img").length).toBeGreaterThan(0);
    const byState = within(screen.getByRole("region", { name: "Jobs by state" })).getByRole("img");
    expect(byState.getAttribute("aria-label")).toMatch(/building 2/);
    expect(byState.getAttribute("aria-label")).toMatch(/needs answers 1/);
    const api = within(screen.getByRole("region", { name: "Repos overview" })).getByRole("link", { name: "acme/api" }).closest("li")!;
    expect(within(api).getByRole("img", { name: /acme\/api/ }).getAttribute("aria-label")).toMatch(/today 2/);
  });

  // work-layout-state step 3: loading, empty and error states.
  it("loading (no data, no error) shows a busy skeleton in the stats, not an alert", () => {
    renderDash(null);
    const stats = screen.getByRole("region", { name: "Lane statistics" });
    expect(within(stats).getByRole("status").getAttribute("aria-busy")).toBe("true");
    expect(within(stats).queryByRole("alert")).toBeNull();
  });

  it("empty (no jobs, no repos) explains the lane is empty and links to a new job", () => {
    renderDash({ lane: "work", stats: { ...STATS, total: 0, open: 0, needsYou: 0 }, repos: [], needsYou: [], series: [] });
    const stats = screen.getByRole("region", { name: "Lane statistics" });
    expect(within(stats).getByText(/No jobs in the work lane yet/)).toBeTruthy();
    expect(within(stats).getByRole("link", { name: "New job" }).getAttribute("href")).toBe("/ops/work-mode/new?lane=work");
  });

  it("error shows an alert with Retry that reloads the dashboard", async () => {
    renderDash(null, "The hub is unavailable.");
    const alert = within(screen.getByRole("region", { name: "Lane statistics" })).getByRole("alert");
    expect(alert.textContent).toContain("The hub is unavailable.");
    await act(async () => {
      fireEvent.click(within(alert).getByRole("button", { name: "Retry" }));
    });
    expect(urls).toContain("/api/ops/console/work/dashboard");
    expect(within(screen.getByRole("region", { name: "Lane statistics" })).queryByRole("alert")).toBeNull();
  });

  it("the stats carry no corner brackets", () => {
    renderDash(DASH);
    expect(screen.getByRole("region", { name: "Lane statistics" }).querySelector("[data-wm-decor='brackets']")).toBeNull();
  });
});
