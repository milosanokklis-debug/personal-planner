import { describe, expect, it } from "vitest";
import { HubError, type AgentRun, type DeviceUsage, type JobPr, type RunSummary, type RunTotals } from "@ops-hub/client";
import { agentsView, d1View, formatCost, formatReset, formatTokens, prCounts, tokenView, windowRows, windowTone } from "@/lib/ops/work-mode-usage-stats";
import { fetchLaneUsage } from "@/lib/ops/work-mode-usage";
import type { PersonClient } from "@/lib/ops/hub";

const NOW = Date.parse("2026-11-30T17:00:00Z"); // 12:00 PM in New York
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const sec = (minAhead: number) => Math.floor((NOW + minAhead * 60_000) / 1000);

const dev = (id: string, lane: "work" | "personal", observedMinAgo: number, windows: DeviceUsage["windows"]): DeviceUsage =>
  ({ device_id: id, device_name: `pc-${id}`, lane, windows, source: "stream", observed_at: iso(observedMinAgo), updated_at: iso(observedMinAgo) });

describe("usage windows per PC", () => {
  it("shows both windows per PC of the lane, with the reset time in the planner's time zone and a stale mark", () => {
    const rows = windowRows([
      dev("b", "work", 5, { five_hour: { pct: 42, resets_at: sec(125), status: "allowed" }, seven_day: { pct: 95, resets_at: sec(3 * 1440), status: "allowed_warning" } }),
      dev("a", "work", 45, { five_hour: { pct: null, resets_at: sec(10), status: "rejected" } }),
      dev("p", "personal", 1, { five_hour: { pct: 10, resets_at: sec(60), status: "allowed" } }),
    ], "work", NOW);
    expect(rows.map((r) => r.device)).toEqual(["pc-a", "pc-b"]);
    expect(rows[0]).toMatchObject({ stale: true, windows: [{ key: "five_hour", pct: null, tone: "red", status: "rejected" }, { key: "seven_day", pct: null, resets: null, tone: "plain" }] });
    expect(rows[1].stale).toBe(false);
    expect(rows[1].windows[0]).toEqual({ key: "five_hour", label: "5-hour", pct: 42, resets: "Mon 2:05 PM (in 2h 5m)", status: "allowed", tone: "green" });
    expect(rows[1].windows[1]).toMatchObject({ label: "7-day", tone: "red", resets: "Thu 12:00 PM (in 3d 0h)" });
  });

  it("formats resets in the given zone, a passed reset and none", () => {
    expect(formatReset(sec(30), NOW, "UTC")).toBe("Mon 5:30 PM (in 30m)");
    expect(formatReset(sec(-30), NOW)).toBe("Mon 11:30 AM (passed)");
    expect(formatReset(null, NOW)).toBeNull();
    expect([windowTone(50, null), windowTone(75, null), windowTone(50, "allowed_warning"), windowTone(90, null), windowTone(null, null)]).toEqual(["green", "amber", "amber", "red", "plain"]);
  });
});

const T = (input: number, output: number, cost: number, runs = 1): RunTotals =>
  ({ runs, input_tokens: input, output_tokens: output, cache_read_tokens: input * 10, cache_write_tokens: 0, cost_usd: cost, num_turns: runs });

const SUMMARY: RunSummary = {
  lane: "work", days: 7, since: iso(7 * 1440),
  totals: T(1000, 100, 9, 6),
  projects: T(0, 0, 0, 0),
  by_role: [{ role: "qualifier", ...T(100, 10, 1) }, { role: "builder", ...T(600, 60, 6, 3) }, { role: "steven", ...T(50, 5, 0.5) }, { role: "console", ...T(250, 25, 1.5) }],
  by_job: [{ job_id: "j1", title: "Fix CI", repo: "acme/api", ...T(500, 50, 4, 2) }, { job_id: "j2", title: null, repo: "acme/web", ...T(200, 20, 3) }],
  by_repo: [{ repo: "acme/web", ...T(200, 20, 3) }, { repo: "acme/api", ...T(500, 50, 4, 2) }],
};

describe("token use", () => {
  it("sums tokens per role, biggest cost first, with role labels and shares", () => {
    const v = tokenView(SUMMARY, "work")!;
    expect(v.days).toBe(7);
    expect(v.totals).toMatchObject({ total: 1000 + 100 + 10_000, cost: 9, runs: 6, share: 1 });
    expect(v.byRole.map((r) => [r.label, r.cost])).toEqual([["Builder", 6], ["Lane console", 1.5], ["Qualifier", 1], ["BigBossSteven", 0.5]]);
    expect(v.byRole[0]).toMatchObject({ input: 600, output: 60, cacheRead: 6000, cacheWrite: 0, total: 6660, runs: 3 });
    expect(v.byRole[0].share).toBeCloseTo(6660 / 11_100);
  });

  it("lists the top jobs (title, else id; with repo) and repos", () => {
    const v = tokenView(SUMMARY, "work", 1)!;
    expect(v.topJobs).toEqual([expect.objectContaining({ key: "j1", label: "Fix CI", sub: "acme/api", cost: 4 })]);
    expect(tokenView(SUMMARY, "work")!.topJobs[1]).toMatchObject({ label: "j2", sub: "acme/web" });
    expect(v.topRepos.map((r) => r.label)).toEqual(["acme/api"]);
  });

  it("is null for no data or the other lane's summary", () => {
    expect(tokenView(null, "work")).toBeNull();
    expect(tokenView(SUMMARY, "personal")).toBeNull();
  });

  it("formats tokens and cost-equivalent", () => {
    expect([formatTokens(950), formatTokens(1500), formatTokens(34_400), formatTokens(1_240_000), formatTokens(25_000_000)]).toEqual(["950", "1.5k", "34k", "1.2M", "25M"]);
    expect([formatCost(0), formatCost(0.004), formatCost(1.234), formatCost(1234.5)]).toEqual(["$0", "<$0.01", "$1.23", "$1,235"]);
  });
});

const run = (o: Partial<AgentRun>): AgentRun => ({
  id: 1, device_id: "d1", device_name: "pc-1", lane: "work", run_key: "k", role: "builder", job_id: "j1", job_title: "Fix CI", repo: "acme/api",
  started_at: iso(30), ended_at: null, outcome: null, running: true, model: "claude-opus-5-5", input_tokens: null, output_tokens: null,
  cache_read_tokens: null, cache_write_tokens: null, cost_usd: null, num_turns: null, duration_ms: null, updated_at: iso(30), ...o,
});

describe("agents", () => {
  it("lists running agents (longest first) and recent runs of the lane without them", () => {
    const running = [run({ run_key: "a", started_at: iso(10) }), run({ run_key: "b", started_at: iso(90), role: "devops" }), run({ run_key: "x", lane: "personal" })];
    const recent = [
      run({ run_key: "a", started_at: iso(10) }),
      run({ run_key: "c", running: false, ended_at: iso(100), started_at: iso(160), outcome: "done", input_tokens: 10, output_tokens: 5, cache_read_tokens: 100, cache_write_tokens: 1, cost_usd: 0.5, duration_ms: 3_600_000 }),
      run({ run_key: "d", running: false, ended_at: null, started_at: iso(500), outcome: "unknown", role: "steven", job_id: null, job_title: null }),
      run({ run_key: "e", running: false, lane: "personal", outcome: "done", ended_at: iso(1) }),
    ];
    const v = agentsView(running, recent, "work", NOW);
    expect(v.running.map((r) => [r.key, r.role, r.durationMs])).toEqual([["d1:b", "Devops", 90 * 60_000], ["d1:a", "Builder", 10 * 60_000]]);
    expect(v.recent.map((r) => r.key)).toEqual(["d1:c", "d1:d"]);
    expect(v.recent[0]).toMatchObject({ outcome: "done", tokens: 116, cost: 0.5, durationMs: 3_600_000, job: "Fix CI", device: "pc-1" });
    expect(v.recent[1]).toMatchObject({ role: "BigBossSteven", job: null, outcome: "unknown", durationMs: null });
  });
});

const pr = (o: Partial<JobPr>): JobPr => ({
  url: `https://github.com/acme/api/pull/${Math.random()}`, job_id: "j", job_title: "t", job_state: "review", repo: "acme/api", lane: "work",
  opened_at: iso(60), merged_at: null, closed_at: null, state: "open", ...o,
});

describe("PR counts", () => {
  it("counts opened, merged and closed-unmerged per repo and per day, and how many of them are still open", () => {
    const prs = [
      pr({}), // opened today, open
      pr({ opened_at: iso(2 * 1440), merged_at: iso(60), closed_at: iso(60), state: "merged" }),
      pr({ repo: "acme/web", opened_at: iso(1440), closed_at: iso(1440 - 30), state: "closed" }),
      pr({ repo: "acme/web", opened_at: iso(3 * 1440), state: "open", job_state: "done" }), // no webhook: inferred merged
      pr({ repo: "acme/old", opened_at: iso(40 * 1440), merged_at: iso(39 * 1440), state: "merged" }), // outside the window
      pr({ lane: "personal", repo: "me/site" }),
    ];
    const c = prCounts(prs, "work", NOW, 14);
    expect(c.totals).toEqual({ opened: 4, merged: 1, closed: 1, open: 1 });
    expect(c.inferred).toBe(1);
    expect(c.repos).toEqual([
      { repo: "acme/api", opened: 2, merged: 1, closed: 0, open: 1 },
      { repo: "acme/web", opened: 2, merged: 0, closed: 1, open: 0 },
    ]);
    expect(c.series).toHaveLength(14);
    expect(c.series.at(-1)).toEqual({ day: "2026-11-30", opened: 1, merged: 1, closed: 0 });
    expect(c.series.at(-2)).toEqual({ day: "2026-11-29", opened: 1, merged: 0, closed: 1 });
    expect(prCounts(prs, "personal", NOW).repos.map((r) => r.repo)).toEqual(["me/site"]);
  });
});

describe("loader", () => {
  it("asks the hub for the lane only, and turns an old hub's 404 into null parts", async () => {
    const calls: string[] = [];
    const notFound = () => Promise.reject(new HubError(404, "not_found", "no such route"));
    const c = {
      getUsageWindows: (q: unknown) => (calls.push(`windows ${JSON.stringify(q)}`), notFound()),
      runSummary: (q: unknown) => (calls.push(`summary ${JSON.stringify(q)}`), notFound()),
      listRuns: (q: unknown) => (calls.push(`runs ${JSON.stringify(q)}`), notFound()),
      listPrs: (q: { lane: string; since: string }) => (calls.push(`prs ${q.lane} ${q.since}`), notFound()),
    } as unknown as PersonClient;
    expect(await fetchLaneUsage(c, "personal", NOW)).toEqual({ windows: null, summaries: { 1: null, 7: null }, running: null, recent: null, prs: null });
    expect(calls).toEqual([
      'windows {"lane":"personal"}', 'summary {"lane":"personal","days":1}', 'summary {"lane":"personal","days":7}',
      'runs {"lane":"personal","running":true,"limit":50}', 'runs {"lane":"personal","limit":30}', `prs personal ${new Date(NOW - 14 * 86_400_000).toISOString()}`,
    ]);
  });

  it("other hub errors still fail the load", async () => {
    const c = { getUsageWindows: () => Promise.reject(new HubError(500, "internal", "x")), runSummary: async () => null, listRuns: async () => [], listPrs: async () => [] } as unknown as PersonClient;
    await expect(fetchLaneUsage(c, "work", NOW)).rejects.toThrow(HubError);
  });
});

describe("a669afb0: hub D1 reads (admin usage d1, hub v3.91 d1.top)", () => {
  const d1 = { day: "2026-11-30", rows_read: 1_000_000, rows_written: 5_000, limit: 5_000_000, guard_pct: 80, paused: false };
  const top = [
    { key: "loop:lease", rows_read: 600_000, rows_written: 0, calls: 1440 },
    { key: "route:GET /d/v1/jobs", rows_read: 250_000, rows_written: 0, calls: 864 },
  ];

  it("gives today's total against the limit and each top key's share of the total in percent", () => {
    expect(d1View({ ...d1, top })).toEqual({
      rowsRead: 1_000_000, limit: 5_000_000, pct: 20, paused: false,
      top: [{ key: "loop:lease", rowsRead: 600_000, share: 60 }, { key: "route:GET /d/v1/jobs", rowsRead: 250_000, share: 25 }],
    });
  });

  it("an older hub: no top is null, no d1 at all is null; a zero total gives zero shares", () => {
    expect(d1View(d1)?.top).toBeNull();
    expect(d1View(undefined)).toBeNull();
    expect(d1View({ ...d1, rows_read: 0, top: [{ ...top[0], rows_read: 0 }] })?.top).toEqual([{ key: "loop:lease", rowsRead: 0, share: 0 }]);
  });
});
