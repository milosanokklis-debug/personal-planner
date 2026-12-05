import type { AdminHealth, AdminUsage, UsageBy, UsageRange, UsageSums } from "@ops-hub/client";

// Hub /admin/usage and /admin/health answers (contract v3.41) for the vitest and Playwright tests. Plain erasable
// TypeScript, so tests/e2e/mock-hub.mjs imports it too.

export const NOW = Date.parse("2026-12-05T12:00:00Z");
const ago = (now: number, min: number) => new Date(now - min * 60_000).toISOString();
const dayOf = (now: number, back: number) => new Date(now - back * 86_400_000).toISOString().slice(0, 10);

const sums = (o: Partial<UsageSums>): UsageSums => ({
  runs: 0, failures: 0, tokens: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0, num_turns: 0, duration_ms: 0, ...o,
});

const KEYS: Record<UsageBy, [string, string, string | null]> = {
  agent: ["ops-builder", "ops-qualifier", null],
  role: ["builder", "qualifier", "console"],
  lane: ["work", "hub", "personal"],
  repo: ["acme/api", "acme/web", null],
  model: ["claude-opus-5-5", "claude-sonnet-5", null],
  project: ["proj-billing", "proj-search", null],
};
const RANGE_DAYS: Record<UsageRange, number> = { "1d": 1, "7d": 7, "30d": 30, "1y": 365 };

/** The full answer: three keys, the first with 4 runs, 1 failure and 8 minutes in total; daily rows over the last 3 days. */
export function usageFixture(by: UsageBy = "agent", range: UsageRange = "7d", now = NOW): AdminUsage {
  const [a, b, c] = KEYS[by];
  const rows = [
    { key: a, ...sums({ runs: 4, failures: 1, tokens: 2_400_000, input_tokens: 40_000, output_tokens: 20_000, cache_read_tokens: 2_200_000, cache_write_tokens: 140_000, cost_usd: 12.5, num_turns: 120, duration_ms: 480_000 }) },
    { key: b, ...sums({ runs: 6, tokens: 900_000, input_tokens: 12_000, output_tokens: 8_000, cache_read_tokens: 850_000, cache_write_tokens: 30_000, cost_usd: 4.25, num_turns: 60, duration_ms: 1_080_000 }) },
    { key: c, ...sums({ runs: 2, failures: 2, tokens: 50_000, input_tokens: 2_000, output_tokens: 1_000, cache_read_tokens: 45_000, cache_write_tokens: 2_000, cost_usd: 0.25, num_turns: 4, duration_ms: 60_000 }) },
  ];
  const total = (k: keyof UsageSums) => rows.reduce((s, r) => s + r[k], 0);
  const totals = sums(Object.fromEntries(Object.keys(sums({})).map((k) => [k, total(k as keyof UsageSums)])));
  const days = [
    { day: dayOf(now, 2), key: a, runs: 1, tokens: 600_000, cost_usd: 3, failures: 0 },
    { day: dayOf(now, 1), key: a, runs: 2, tokens: 1_200_000, cost_usd: 6.5, failures: 1 },
    { day: dayOf(now, 1), key: b, runs: 4, tokens: 600_000, cost_usd: 3, failures: 0 },
    { day: dayOf(now, 0), key: a, runs: 1, tokens: 600_000, cost_usd: 3, failures: 0 },
    { day: dayOf(now, 0), key: b, runs: 2, tokens: 300_000, cost_usd: 1.25, failures: 0 },
    { day: dayOf(now, 0), key: c, runs: 2, tokens: 50_000, cost_usd: 0.25, failures: 2 },
  ];
  return { by, range, since_day: dayOf(now, RANGE_DAYS[range] - 1), totals, rows, days };
}

/** A hub with no runs in the window. */
export function emptyUsageFixture(by: UsageBy = "agent", range: UsageRange = "7d", now = NOW): AdminUsage {
  return { by, range, since_day: dayOf(now, RANGE_DAYS[range] - 1), totals: sums({}), rows: [], days: [] };
}

/** Hourly samples over the last `hours`, oldest first. */
function history(now: number, hours: number) {
  return Array.from({ length: hours }, (_, i) => {
    const h = hours - 1 - i;
    const day = Math.sin((i / 24) * 2 * Math.PI);
    return { at: ago(now, h * 60), cpu_pct: Math.round(30 + 15 * day), mem_pct: Math.round(58 + 4 * day), swap_pct: 5, disk_free_gb: 80 + Math.round((hours - i) / 24), load1: Math.round((1 + 0.6 * day) * 100) / 100 };
  });
}

/** The full answer: a healthy PC with 7 days of history, a stale PC (40 min, red) without metrics, one red CI run. */
export function healthFixture(now = NOW): AdminHealth {
  return {
    at: new Date(now).toISOString(),
    cron: { last_run_at: ago(now, 1) },
    devices: [
      {
        id: "d-zeepo", name: "zeepo", lane: "work", last_heartbeat_at: ago(now, 1),
        metrics: { cpu_pct: 42, mem_pct: 61, swap_pct: 5, disk_free_gb: 80, load1: 1.25 },
        units: { "ops-listener": "active" },
        timers: { clean: ago(now, 60), watchdog: ago(now, 5), update: ago(now, 120), sweep: ago(now, 600) },
        metrics_history: history(now, 7 * 24),
      },
      { id: "d-old", name: "old-pc", lane: "personal", last_heartbeat_at: ago(now, 40), metrics: null, units: null, timers: null, metrics_history: [] },
    ],
    outbox: { pending: 0, oldest_at: null },
    feeds: [
      { device_id: "d-zeepo", device_name: "zeepo", feed: "scholarships", last_success_at: ago(now, 30), last_error_at: null, last_error: null, items: 12, updated_at: ago(now, 30) },
    ],
    ci: [
      { repo: "acme/api", workflow: "ci", conclusion: "failure", run_url: "https://github.com/acme/api/actions/runs/1", updated_at: ago(now, 20), red: true },
      { repo: "acme/web", workflow: "ci", conclusion: "success", run_url: "https://github.com/acme/web/actions/runs/2", updated_at: ago(now, 50), red: false },
    ],
    auditors: [{ agent: "auditor:code", last_run_at: ago(now, 300), last_outcome: "done" }],
  };
}

/** A fresh hub: the cron ran, nothing else is reported yet. */
export function emptyHealthFixture(now = NOW): AdminHealth {
  return { at: new Date(now).toISOString(), cron: { last_run_at: ago(now, 1) }, devices: [], outbox: { pending: 0, oldest_at: null }, feeds: [], ci: [], auditors: [] };
}

/** An old hub (before v3.41) answers the admin routes with this 404 body. */
export const NOT_FOUND = { error: "not_found", detail: "no route" };
