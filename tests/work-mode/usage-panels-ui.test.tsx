// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRun, DeviceUsage, JobPr, RunSummary, RunTotals } from "@ops-hub/client";
import type { LaneUsage } from "@/lib/ops/work-mode-usage";

vi.mock("next/navigation", () => ({
  usePathname: () => "/ops/work-mode",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { D1Reads, UsagePanels } from "@/components/work-mode/usage-panels";

const NOW = Date.parse("2026-11-30T17:00:00Z");
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const sec = (minAhead: number) => Math.floor((NOW + minAhead * 60_000) / 1000);
const T = (input: number, cost: number, runs = 1): RunTotals => ({ runs, input_tokens: input, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: cost, num_turns: runs });
const summary = (days: 1 | 7, scale: number): RunSummary => ({
  lane: "work", days, since: iso(days * 1440), totals: T(3000 * scale, 3 * scale, 3),
  projects: T(0, 0, 0),
  by_role: [{ role: "builder", ...T(2000 * scale, 2 * scale) }, { role: "console", ...T(1000 * scale, 1 * scale) }],
  by_job: [{ job_id: "job-w1", title: "Fix CI", repo: "acme/api", ...T(2000 * scale, 2 * scale) }],
  by_repo: [{ repo: "acme/api", ...T(2000 * scale, 2 * scale) }],
});
const device = (id: string, lane: "work" | "personal", minAgo: number): DeviceUsage => ({
  device_id: id, device_name: id, lane, source: "stream", observed_at: iso(minAgo), updated_at: iso(minAgo),
  windows: { five_hour: { pct: 42, resets_at: sec(65), status: "allowed" }, seven_day: { pct: 91, resets_at: sec(2000), status: "allowed_warning" } },
});
const run = (o: Partial<AgentRun>): AgentRun => ({
  id: 1, device_id: "work-pc", device_name: "work-pc", lane: "work", run_key: "k1", role: "builder", job_id: "job-w1", job_title: "Fix CI", repo: "acme/api",
  started_at: iso(20), ended_at: null, outcome: null, running: true, model: null, input_tokens: null, output_tokens: null, cache_read_tokens: null,
  cache_write_tokens: null, cost_usd: null, num_turns: null, duration_ms: null, updated_at: iso(1), ...o,
});
const pr = (o: Partial<JobPr>): JobPr => ({
  url: "https://github.com/acme/api/pull/1", job_id: "job-w1", job_title: "Fix CI", job_state: "review", repo: "acme/api", lane: "work",
  opened_at: iso(60), merged_at: null, closed_at: null, state: "open", ...o,
});

const DATA: LaneUsage = {
  // The hub only sends the asked lane; the panels filter again, so the personal rows here must not show.
  windows: [device("work-pc", "work", 5), device("work-laptop", "work", 90), device("home-pc", "personal", 1)],
  summaries: { 1: summary(1, 1), 7: summary(7, 10) },
  running: [run({}), run({ run_key: "p", lane: "personal", device_name: "home-pc", job_title: "Personal job" })],
  recent: [run({ run_key: "k0", role: "steven", running: false, outcome: "done", ended_at: iso(100), started_at: iso(130), input_tokens: 1500, cost_usd: 0.4 })],
  prs: [pr({}), pr({ url: "https://github.com/acme/web/pull/2", repo: "acme/web", state: "merged", merged_at: iso(30), closed_at: iso(30) }), pr({ url: "u3", repo: "me/site", lane: "personal" })],
};
const EMPTY: LaneUsage = { windows: null, summaries: { 1: null, 7: null }, running: null, recent: null, prs: null };

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(DATA), { status: 200, headers: { "content-type": "application/json" } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const region = (name: string) => screen.getByRole("region", { name });

describe("usage panels", () => {
  it("gives a meter with an unknown percent a value, so the meter role stays valid", () => {
    const unknown = { ...device("work-pc", "work", 5), windows: { five_hour: { pct: null, resets_at: null, status: null }, seven_day: null } } as unknown as DeviceUsage;
    render(<UsagePanels lane="work" initial={{ ...DATA, windows: [unknown] }} now={NOW} />);
    const m = within(region("Claude usage per PC")).getAllByRole("meter")[0];
    expect(m.getAttribute("aria-valuenow")).not.toBeNull();
    expect(m.getAttribute("aria-valuetext")).toBe("unknown");
  });

  it("shows the lane's PCs with both windows, reset times and a stale mark, and no PC of the other lane", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    const w = region("Claude usage per PC");
    expect(within(w).getByText("work-pc")).toBeTruthy();
    expect(within(w).queryByText("home-pc")).toBeNull();
    expect(within(w).getAllByRole("meter")).toHaveLength(4);
    expect(within(w).getByRole("meter", { name: "work-pc 5-hour window" }).getAttribute("aria-valuenow")).toBe("42");
    expect(within(w).getAllByText(/resets Mon 1:05 PM \(in 1h 5m\)/)).toHaveLength(2);
    expect(within(w).getAllByText("stale")).toHaveLength(1);
    // Sorted by name: work-laptop (90 min old) is first and stale.
    const first = w.querySelector("li") as HTMLElement;
    expect(within(first).getByText("work-laptop")).toBeTruthy();
    expect(within(first).getByText("stale")).toBeTruthy();
  });

  it("shows token use by role with cost-equivalent, and the 1d/7d toggle switches the window", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    const t = region("Token use");
    expect(within(t).getByText(/cost-equivalent, not billed/)).toBeTruthy();
    expect(within(t).getByText("$3.00")).toBeTruthy();
    const byRole = within(t).getByRole("table", { name: "By role" });
    expect(within(byRole).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["Builder", "Lane console"]);
    expect(within(t).getByRole("link", { name: "Fix CI" }).getAttribute("href")).toContain("job-w1");
    fireEvent.click(within(t).getByRole("button", { name: "7 days" }));
    expect(within(t).getByRole("button", { name: "7 days" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(t).getByText("$30.00")).toBeTruthy();
  });

  it("lists the lane's running agents and recent runs", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    const a = region("Agents");
    expect(within(a).getByText("running")).toBeTruthy();
    expect(within(a).getByText("Builder")).toBeTruthy();
    expect(within(a).queryByText("Personal job")).toBeNull();
    expect(within(a).getByText("BigBossSteven")).toBeTruthy();
    expect(within(a).getByText(/1\.5k tokens · \$0\.40/)).toBeTruthy();
  });

  it("counts the lane's PRs per repo", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    const p = region("Pull requests");
    expect(within(p).getByText(/2 opened · 1 merged · 0 closed/)).toBeTruthy();
    const perRepo = within(p).getByRole("table", { name: "Per repo" });
    expect(within(perRepo).getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["acme/api", "acme/web"]);
    expect(within(p).queryByText("me/site")).toBeNull();
    expect(within(p).getByLabelText(/GitHub webhook/)).toBeTruthy();
  });

  it("an old hub (no v3.18 routes) shows 'No data yet' in every panel, not an error", () => {
    render(<UsagePanels lane="work" initial={EMPTY} now={NOW} />);
    for (const name of ["Claude usage per PC", "Token use", "Agents", "Pull requests"]) expect(within(region(name)).getByText("No data yet.")).toBeTruthy();
  });

  it("a hub failure shows its reason once", () => {
    render(<UsagePanels lane="work" initial={null} now={NOW} error="The hub is unavailable." />);
    expect(screen.getByText("The hub is unavailable.")).toBeTruthy();
  });

  it("refreshes from the lane's usage route", async () => {
    vi.useFakeTimers();
    render(<UsagePanels lane="personal" initial={EMPTY} now={NOW} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(vi.mocked(fetch).mock.calls.map((c) => String(c[0]))).toEqual(["/api/ops/console/personal/usage"]);
  });

  // AC step 4: cost/tokens trend, builder slots, PR activity.
  it("the token panel shows a per-day cost trend of the recent runs, its numbers in the label", () => {
    const day = (d: number) => iso(d * 1440 + 10);
    const recent = [
      run({ run_key: "r1", running: false, outcome: "done", started_at: day(0), ended_at: day(0), cost_usd: 2, input_tokens: 2000 }),
      run({ run_key: "r2", running: false, outcome: "done", started_at: day(1), ended_at: day(1), cost_usd: 1, input_tokens: 1000 }),
      run({ run_key: "r3", running: false, outcome: "done", started_at: day(3), ended_at: day(3), cost_usd: 0.5, input_tokens: 500 }),
    ];
    render(<UsagePanels lane="work" initial={{ ...DATA, recent }} now={NOW} />);
    const trend = within(region("Token use")).getByRole("img", { name: /per day/i });
    const label = trend.getAttribute("aria-label")!;
    expect(label).toMatch(/\$2\.00/);
    expect(label).toMatch(/\$1\.00/);
    expect(label).toMatch(/\$0\.50/);
  });

  it("the cost trend never invents a cost and spans at most 14 days", () => {
    const day = (d: number) => iso(d * 1440 + 10);
    const recent = [
      run({ run_key: "r1", running: false, outcome: "done", started_at: day(0), ended_at: day(0), cost_usd: null, input_tokens: 2000 }),
      run({ run_key: "r2", running: false, outcome: "done", started_at: day(1), ended_at: day(1), cost_usd: 1, input_tokens: 1000 }),
      run({ run_key: "r3", running: false, outcome: "done", started_at: day(40), ended_at: day(40), cost_usd: 9, input_tokens: 500 }),
    ];
    render(<UsagePanels lane="work" initial={{ ...DATA, recent }} now={NOW} />);
    const label = within(region("Token use")).getByRole("img", { name: /per day/i }).getAttribute("aria-label")!;
    expect(label).toMatch(/today –/);
    expect(label).not.toMatch(/\$9\.00/);
    expect(label).toMatch(/^Cost per day, last 30 runs, Nov 17 to today/);
  });

  it("builder slots show the PCs busy out of the lane's PCs", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    expect(within(region("Builder slots")).getByText("1 of 2 PCs busy")).toBeTruthy();
  });

  it("PR activity has a per-day chart with its numbers", () => {
    render(<UsagePanels lane="work" initial={DATA} now={NOW} />);
    expect(within(region("Pull requests")).getByRole("img", { name: /PRs/ }).getAttribute("aria-label")).toMatch(/today 2/);
  });

  it("a null usage part still shows 'No data yet' in the new panels", () => {
    render(<UsagePanels lane="work" initial={EMPTY} now={NOW} />);
    expect(within(region("Builder slots")).getByText("No data yet.")).toBeTruthy();
    expect(within(region("Token use")).queryByRole("img")).toBeNull();
  });
});

describe("a669afb0: D1 reads panel", () => {
  const d1 = { day: "2026-11-30", rows_read: 1_000_000, rows_written: 5_000, limit: 5_000_000, guard_pct: 80, paused: false };
  const top = [
    { key: "loop:lease", rows_read: 600_000, rows_written: 0, calls: 1440 },
    { key: "route:GET /d/v1/jobs", rows_read: 250_000, rows_written: 0, calls: 864 },
  ];

  it("shows today's rows read against the limit and the top keys with their share", () => {
    render(<D1Reads d1={{ ...d1, top }} />);
    const p = region("D1 reads");
    expect(p.textContent).toContain("1,000,000 of 5,000,000 rows read today (20%)");
    const row = within(p).getByRole("row", { name: /loop:lease/ });
    expect(row.textContent).toContain("600,000");
    expect(row.textContent).toContain("60%");
    expect(within(p).getByRole("row", { name: /route:GET \/d\/v1\/jobs/ }).textContent).toContain("25%");
  });

  it("an older hub without d1.top shows the total and no table; without d1, No data yet.", () => {
    render(<D1Reads d1={d1} />);
    expect(region("D1 reads").textContent).toContain("1,000,000 of 5,000,000 rows read today (20%)");
    expect(within(region("D1 reads")).queryByRole("table")).toBeNull();
    cleanup();
    render(<D1Reads d1={undefined} />);
    expect(within(region("D1 reads")).getByText("No data yet.")).toBeTruthy();
  });
});
