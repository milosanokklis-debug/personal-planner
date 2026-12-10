import type { AdminHealth, AdminUsage, Auditor, AuditorsResponse, FindingsResponse, SweepReport, UsageBy, UsageRange, UsageSums } from "@ops-hub/client";

// Hub /admin/usage and /admin/health answers (contract v3.41) and the auditor reads (v3.42) for the vitest and Playwright tests. Plain erasable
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

const auditor = (o: Partial<Auditor> & Pick<Auditor, "key">): Auditor => ({
  enabled: true, cadence: "daily", targets: null, last_run_at: null, next_run_at: null, current_target: null, running_job_id: null, running_test: false, last_skip_reason: null, last_skip_at: null,
  selftest: { state: "passed", at: null, details: null },
  stats: { fix_jobs_started: 0, fix_jobs_merged: 0, cost_usd: 0, fix_cost_usd: 0, findings_open: 0 }, ...o,
});

/** Hub v3.56 stats.sweep (not in the vendored client 0.19.0): 3 real sweeps in 7 days, nothing freed by the last one. */
const laneSweepStats = (now: number) => {
  const stats = {
    fix_jobs_started: 0, fix_jobs_merged: 0, cost_usd: 0, fix_cost_usd: 0, findings_open: 0,
    sweep: { last_run_at: ago(now, 20), runs: 3, scheduled: 2, early: 1, manual: 0, freed_count: 3, freed_mb: 150.5,
      mem_before: 54.4, mem_after: 53.6, swap_before: 78, swap_after: 78.2, period_days: 7 },
  };
  return stats;
};

/** agent-audit off (weekly), hub-audit running on a target with a failed self-test, lane-sweep hourly; kill switch off. */
export function auditorsFixture(now = NOW): AuditorsResponse {
  return {
    kill_switch: false,
    auditors: [
      auditor({ key: "agent-audit", enabled: false, cadence: "weekly", last_run_at: ago(now, 3 * 1440), selftest: { state: "passed", at: ago(now, 3 * 1440), details: null },
        stats: { fix_jobs_started: 1, fix_jobs_merged: 1, cost_usd: 1.2, fix_cost_usd: 0.8, findings_open: 1 } }),
      auditor({ key: "agent-improver", cadence: "weekly", selftest: { state: "passed", at: ago(now, 1440), details: null } }),
      auditor({ key: "hub-audit", last_run_at: ago(now, 300), next_run_at: ago(now, -19 * 60), current_target: "agent:ops-builder", running_job_id: "job-w2",
        selftest: { state: "failed", at: ago(now, 300), details: { error: "baseline query timed out" } },
        stats: { fix_jobs_started: 3, fix_jobs_merged: 2, cost_usd: 14.75, fix_cost_usd: 9.5, findings_open: 2 } }),
      auditor({ key: "hub-improver", enabled: false, cadence: "monthly", selftest: { state: null, at: null, details: null } }),
      auditor({ key: "lane-sweep", cadence: "hourly", last_run_at: ago(now, 20), next_run_at: ago(now, -40), selftest: { state: null, at: null, details: null },
        stats: laneSweepStats(now) }),
    ],
  };
}

type FindingRow = FindingsResponse["findings"][number];
const finding = (now: number, o: Partial<FindingRow> & Pick<FindingRow, "id" | "auditor" | "target" | "summary">): FindingRow => ({
  kind: "cost", fingerprint: o.id, metric: null, baseline: null, state: "fixed", fix_job_id: o.fix_job?.id ?? null, revert_of: null,
  after_fix: null, after_fix_value: null, after_fix_note: null, after_fix_at: null, created_by: `auditor:${o.auditor}`,
  created_at: ago(now, 2 * 1440), updated_at: ago(now, 60), notes: [], fix_job: null, ...o,
});
const fixJob = (id: string, state: "done" | "building" | "review", pr_urls: string[]) => ({ id, state, pr_url: pr_urls[0] ?? null, pr_urls });

/** Newest first: each after_fix value, a pending one, one with too few runs, one with no fix job; two target notes. */
export function findingsFixture(now = NOW): FindingsResponse {
  return {
    findings: [
      finding(now, { id: "fd-6", auditor: "lane-sweep", target: "device:d-zeepo", summary: "Swap stays above 60% after sweeps", state: "open", created_at: ago(now, 30) }),
      finding(now, { id: "fd-7", auditor: "agent-improver", target: "agent:ops-builder", kind: "enhance", summary: "Builder could reuse the repo graph before grepping", state: "open", created_at: ago(now, 10) }),
      finding(now, { id: "fd-5", auditor: "hub-audit", target: "agent:ops-qualifier", summary: "Qualifier turns grew 40% in a week", after_fix_note: "insufficient_runs",
        fix_job: fixJob("job-w4", "done", ["https://github.com/acme/api/pull/31"]) }),
      finding(now, { id: "fd-4", auditor: "agent-audit", target: "repo:acme/web", summary: "Builder reruns the full e2e suite each step", state: "fixing",
        fix_job: fixJob("job-w3", "building", []) }),
      finding(now, { id: "fd-3", auditor: "agent-audit", target: "repo:acme/api", summary: "Reviewer reads the whole repo", after_fix: "worse", after_fix_value: 3.4, after_fix_at: ago(now, 120),
        fix_job: fixJob("job-w4", "done", ["https://github.com/acme/api/pull/29"]) }),
      finding(now, { id: "fd-2", auditor: "hub-audit", target: "agent:ops-builder", summary: "Builder cost per job above baseline", after_fix: "no_change", after_fix_value: 2.1, after_fix_at: ago(now, 240),
        fix_job: fixJob("job-w2", "review", ["https://github.com/acme/api/pull/12", "https://github.com/acme/web/pull/5"]) }),
      finding(now, { id: "fd-1", auditor: "hub-audit", target: "agent:ops-builder", summary: "Builder turns per step doubled", after_fix: "improved", after_fix_value: 0.6, after_fix_at: ago(now, 1440),
        fix_job: fixJob("job-w4", "done", ["https://github.com/acme/api/pull/27"]) }),
    ],
    target_notes: [
      { id: 1, auditor: "hub-audit", target: "agent:ops-builder", text: "Opus on purpose for critical jobs; judge cost per merged PR.", actor: "person:owner", created_at: ago(now, 3 * 1440) },
      { id: 2, auditor: "agent-audit", target: "repo:acme/web", text: "e2e needs a browser; CI has none.", actor: "person:owner", created_at: ago(now, 1440) },
    ],
  };
}

const sweep = (now: number, id: number, device_id: string, minAgo: number, o: Partial<SweepReport> = {}): SweepReport => ({
  id, device_id, command_id: null, dry_run: false, freed_count: 0, freed_mb: 0, mem_before: 70, mem_after: 70, swap_before: 20, swap_after: 20, details: null, created_at: ago(now, minAgo), ...o,
});

/** Newest first: four in the last 7 days on two PCs (one a dry run of 300 MB), one 10 days ago. */
export function sweepsFixture(now = NOW): { sweeps: SweepReport[] } {
  return {
    sweeps: [
      sweep(now, 5, "d-zeepo", 20, { freed_count: 4, freed_mb: 512.5, mem_before: 81, mem_after: 66, swap_before: 40, swap_after: 22 }),
      sweep(now, 4, "d-zeepo", 80, { dry_run: true, freed_count: 2, freed_mb: 300 }),
      sweep(now, 3, "d-old", 2 * 1440, { freed_count: 1, freed_mb: 128 }),
      sweep(now, 2, "d-zeepo", 6 * 1440),
      sweep(now, 1, "d-old", 10 * 1440, { freed_count: 6, freed_mb: 2048 }),
    ],
  };
}

/** An old hub (before v3.41) answers the admin routes with this 404 body. */
export const NOT_FOUND = { error: "not_found", detail: "no route" };
