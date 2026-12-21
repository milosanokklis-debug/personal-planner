import type { AgentRun, DeviceUsage, JobPr, Lane, RunRole, RunSummary, RunTotals, UsageWindowName } from "@ops-hub/client";
import type { HubD1 } from "./hub-admin";
import { TZ, dayKey, formatDuration, lastDays } from "./work-mode-stats";

/**
 * The Work Mode dashboard's usage panels (hub contract v3.18): pure functions of the hub's usage windows, agent runs,
 * run summaries and PR record, the lane and `now`. Client-safe. Every function filters to `lane` again, so a row of
 * the other lane never shows even if the hub sent one.
 */

// ---- usage windows ----

/** A PC's reading older than this shows as stale. */
export const STALE_MS = 30 * 60_000;
export const WINDOW_LABEL: Record<UsageWindowName, string> = { five_hour: "5-hour", seven_day: "7-day" };
export type Tone = "green" | "amber" | "red" | "plain";
export type WindowView = { key: UsageWindowName; label: string; pct: number | null; resets: string | null; status: string | null; tone: Tone };
export type DeviceWindows = { deviceId: string; device: string; lane: Lane; source: string; observedAt: string; stale: boolean; windows: WindowView[] };

const timeFmt = new Map<string, Intl.DateTimeFormat>();
/** "Mon 2:30 PM" in the time zone. */
function weekdayTime(ms: number, tz: string): string {
  let f = timeFmt.get(tz);
  if (!f) timeFmt.set(tz, (f = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "2-digit" })));
  return f.format(new Date(ms));
}

/** When a window resets (Unix seconds), in `tz`, with the time left: "Mon 2:30 PM (in 3h 5m)"; null when unknown. */
export function formatReset(resetsAt: number | null, now: number, tz = TZ): string | null {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return null;
  const at = resetsAt * 1000;
  return at <= now ? `${weekdayTime(at, tz)} (passed)` : `${weekdayTime(at, tz)} (in ${formatDuration(at - now)})`;
}

export function windowTone(pct: number | null, status: string | null): Tone {
  if (status === "rejected" || (pct !== null && pct >= 90)) return "red";
  if (pct === null) return "plain";
  return pct >= 70 || status === "allowed_warning" ? "amber" : "green";
}

/** One row per PC of the lane, with both windows (null numbers when the PC did not report one). */
/** The PCs' windows in `lane`, or in every lane when it is null. */
export function windowRows(rows: DeviceUsage[], lane: Lane | null, now: number, tz = TZ): DeviceWindows[] {
  return rows
    .filter((r) => lane === null || r.lane === lane)
    .map((r) => ({
      deviceId: r.device_id,
      device: r.device_name,
      lane: r.lane,
      source: r.source,
      observedAt: r.observed_at,
      stale: now - Date.parse(r.observed_at) > STALE_MS,
      windows: (Object.keys(WINDOW_LABEL) as UsageWindowName[]).map((key) => {
        const w = r.windows[key];
        const pct = w?.pct ?? null;
        const status = w?.status ?? null;
        return { key, label: WINDOW_LABEL[key], pct, resets: formatReset(w?.resets_at ?? null, now, tz), status, tone: windowTone(pct, status) };
      }),
    }))
    .sort((a, b) => a.device.localeCompare(b.device));
}

// ---- token use ----

export const ROLE_LABEL: Partial<Record<RunRole, string>> = { qualifier: "Qualifier", builder: "Builder", steven: "BigBossSteven", devops: "Devops", console: "Lane console" };

export type TokenRow = {
  key: string;
  label: string;
  /** The repo of a job row. */
  sub: string | null;
  runs: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  total: number;
  cost: number;
  /** Share of the window's total tokens, 0..1. */
  share: number;
};
export type TokenView = { days: RunSummary["days"]; totals: TokenRow; byRole: TokenRow[]; topJobs: TokenRow[]; topRepos: TokenRow[] };

export const totalTokens = (t: Pick<RunTotals, "input_tokens" | "output_tokens" | "cache_read_tokens" | "cache_write_tokens">) =>
  t.input_tokens + t.output_tokens + t.cache_read_tokens + t.cache_write_tokens;

function tokenRow(key: string, label: string, sub: string | null, t: RunTotals, all: number): TokenRow {
  const total = totalTokens(t);
  return {
    key, label, sub, runs: t.runs, input: t.input_tokens, output: t.output_tokens, cacheRead: t.cache_read_tokens, cacheWrite: t.cache_write_tokens,
    total, cost: t.cost_usd, share: all > 0 ? total / all : 0,
  };
}

const byWeight = (a: TokenRow, b: TokenRow) => b.cost - a.cost || b.total - a.total || a.label.localeCompare(b.label);

/** Totals, every role that ran (biggest first) and the top `n` jobs and repos of one summary window; null for none. */
export function tokenView(s: RunSummary | null, lane: Lane, n = 5): TokenView | null {
  if (!s || (s.lane !== null && s.lane !== lane)) return null;
  const all = totalTokens(s.totals);
  const byRole = s.by_role.flatMap((r) => { const label = ROLE_LABEL[r.role]; return label ? [tokenRow(r.role, label, null, r, all)] : []; }).sort(byWeight);
  return {
    days: s.days,
    totals: tokenRow("total", "All agents", null, s.totals, all),
    byRole,
    topJobs: s.by_job.map((j) => tokenRow(j.job_id, j.title ?? j.job_id, j.repo, j, all)).sort(byWeight).slice(0, n),
    topRepos: s.by_repo.map((r) => tokenRow(r.repo, r.repo, null, r, all)).sort(byWeight).slice(0, n),
  };
}

/** "950", "34k", "1.2M". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${n < 10_000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") : Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0).replace(/\.0$/, "")}M`;
}

/** "$1.23", "<$0.01", "$0". */
export function formatCost(usd: number): string {
  if (usd <= 0) return "$0";
  if (usd < 0.01) return "<$0.01";
  return `$${usd < 100 ? usd.toFixed(2) : Math.round(usd).toLocaleString("en-US")}`;
}

// ---- hub D1 reads ----

export type D1KeyRow = { key: string; rowsRead: number; share: number };
export type D1View = { rowsRead: number; limit: number; pct: number; paused: boolean; top: D1KeyRow[] | null };

/** Today's hub D1 rows read against the daily limit and (hub v3.91) its largest readers with their share of the total;
 * null from a hub without `d1`. */
export function d1View(d1: HubD1 | null | undefined): D1View | null {
  if (!d1) return null;
  const share = (n: number) => (d1.rows_read > 0 ? Math.round((n / d1.rows_read) * 100) : 0);
  return {
    rowsRead: d1.rows_read, limit: d1.limit, pct: Math.round((d1.rows_read / d1.limit) * 100), paused: d1.paused,
    top: d1.top?.map((k) => ({ key: k.key, rowsRead: k.rows_read, share: share(k.rows_read) })) ?? null,
  };
}

// ---- agents ----

export type AgentRow = {
  key: string;
  role: string;
  jobId: string | null;
  job: string | null;
  repo: string | null;
  device: string;
  startedAt: string;
  /** Running: time so far; ended: the run's length; null when unknown. */
  durationMs: number | null;
  running: boolean;
  outcome: string | null;
  tokens: number;
  cost: number | null;
};

function agentRow(r: AgentRun, now: number): AgentRow {
  const end = r.running ? now : r.ended_at ? Date.parse(r.ended_at) : Number.NaN;
  const dur = r.duration_ms ?? end - Date.parse(r.started_at);
  return {
    key: `${r.device_id}:${r.run_key}`,
    role: ROLE_LABEL[r.role] ?? r.role,
    jobId: r.job_id,
    job: r.job_title ?? r.job_id,
    repo: r.repo,
    device: r.device_name,
    startedAt: r.started_at,
    durationMs: r.running ? now - Date.parse(r.started_at) : Number.isFinite(dur) ? dur : null,
    running: r.running,
    outcome: r.running ? null : r.outcome,
    tokens: totalTokens({
      input_tokens: r.input_tokens ?? 0, output_tokens: r.output_tokens ?? 0, cache_read_tokens: r.cache_read_tokens ?? 0, cache_write_tokens: r.cache_write_tokens ?? 0,
    }),
    cost: r.cost_usd,
  };
}

/** Running agents (longest-running first) and the `n` most recent other runs of the lane. */
export function agentsView(running: AgentRun[], recent: AgentRun[], lane: Lane, now: number, n = 10): { running: AgentRow[]; recent: AgentRow[] } {
  const live = running.filter((r) => r.lane === lane && r.running);
  const liveKeys = new Set(live.map((r) => `${r.device_id}:${r.run_key}`));
  return {
    running: live.map((r) => agentRow(r, now)).sort((a, b) => a.startedAt.localeCompare(b.startedAt)),
    recent: recent
      .filter((r) => r.lane === lane && !r.running && !liveKeys.has(`${r.device_id}:${r.run_key}`))
      .sort((a, b) => b.started_at.localeCompare(a.started_at))
      .slice(0, n)
      .map((r) => agentRow(r, now)),
  };
}

// ---- PRs ----

export type PrRepoRow = { repo: string; opened: number; merged: number; closed: number; open: number };
export type PrCountDay = { day: string; opened: number; merged: number; closed: number };
export type PrCounts = {
  days: number;
  totals: Omit<PrRepoRow, "repo">;
  repos: PrRepoRow[];
  series: PrCountDay[];
  /** Rows still open on the hub whose job is done: a repo without the webhook; counted as merged, with no date. */
  inferred: number;
};

/**
 * PRs opened, merged and closed without merge per repo and per day over the last `days` days (in `tz`), and how many
 * of the PRs in the window are still open (the hub list starts `days` ago). The hub's PR record is the source; a PR
 * the webhook never closed but whose job is done counts as merged (not open), since repos without the webhook leave
 * their rows open.
 */
export function prCounts(prs: JobPr[], lane: Lane, now: number, days = 14, tz = TZ): PrCounts {
  const keys = lastDays(now, days, tz);
  const series = new Map(keys.map((day) => [day, { day, opened: 0, merged: 0, closed: 0 }]));
  const repos = new Map<string, PrRepoRow>();
  let inferred = 0;
  const bump = (iso: string | null, k: "opened" | "merged" | "closed", repo: PrRepoRow) => {
    const d = iso ? series.get(dayKey(iso, tz)) : undefined;
    if (!d) return;
    d[k]++;
    repo[k]++;
  };
  for (const p of prs) {
    if (p.lane !== lane) continue;
    const row = repos.get(p.repo) ?? { repo: p.repo, opened: 0, merged: 0, closed: 0, open: 0 };
    repos.set(p.repo, row);
    bump(p.opened_at, "opened", row);
    if (p.state === "merged") bump(p.merged_at, "merged", row);
    else if (p.state === "closed") bump(p.closed_at, "closed", row);
    else if (p.job_state === "done") inferred++;
    else row.open++;
  }
  const list = [...repos.values()].filter((r) => r.opened + r.merged + r.closed + r.open > 0)
    .sort((a, b) => b.opened + b.merged + b.closed + b.open - (a.opened + a.merged + a.closed + a.open) || a.repo.localeCompare(b.repo));
  const sum = (k: keyof Omit<PrRepoRow, "repo">) => list.reduce((n, r) => n + r[k], 0);
  return { days, totals: { opened: sum("opened"), merged: sum("merged"), closed: sum("closed"), open: sum("open") }, repos: list, series: [...series.values()], inferred };
}

// ---- cost trend ----

export type CostDay = { day: string; cost: number | null; tokens: number; runs: number };
const SPAN_DAYS = 14;

/**
 * Cost (sum of the known `cost_usd`), tokens and runs per day of the lane's finished runs in `recent`, bucketed by the
 * day each run started (in `tz`). A contiguous range from the oldest run's day to today, at most `SPAN_DAYS`, oldest
 * first, with days without runs at 0; a day whose runs all lack a cost has cost null. Empty when the lane has no
 * finished run.
 */
export function costByDay(recent: AgentRun[], lane: Lane, now: number, tz = TZ): CostDay[] {
  const days = new Map<string, CostDay>(lastDays(now, SPAN_DAYS, tz).map((day) => [day, { day, cost: 0, tokens: 0, runs: 0 }]));
  let first: string | null = null;
  for (const r of recent) {
    if (r.lane !== lane || r.running) continue;
    const key = dayKey(r.started_at, tz);
    if (!first || key < first) first = key;
    const d = days.get(key);
    if (!d) continue;
    d.cost = d.runs === 0 || d.cost === null ? r.cost_usd : r.cost_usd === null ? d.cost : d.cost + r.cost_usd;
    d.runs++;
    d.tokens += totalTokens({
      input_tokens: r.input_tokens ?? 0, output_tokens: r.output_tokens ?? 0, cache_read_tokens: r.cache_read_tokens ?? 0, cache_write_tokens: r.cache_write_tokens ?? 0,
    });
  }
  return first ? [...days.values()].filter((d) => d.day >= first!) : [];
}

// ---- builder slots ----

export type SlotRow = { deviceId: string; device: string; busy: boolean; roles: string[] };

/**
 * The lane's known PCs (the union, by device, of its usage windows and its running runs), each busy while at least
 * one of the lane's runs is running on it, with the running roles. Sorted by name.
 */
export function slotRows(windows: DeviceUsage[] | null, running: AgentRun[] | null, lane: Lane): SlotRow[] {
  const rows = new Map<string, SlotRow>();
  for (const w of windows ?? []) {
    if (w.lane === lane && !rows.has(w.device_id)) rows.set(w.device_id, { deviceId: w.device_id, device: w.device_name, busy: false, roles: [] });
  }
  for (const r of running ?? []) {
    if (r.lane !== lane || !r.running) continue;
    const row = rows.get(r.device_id) ?? { deviceId: r.device_id, device: r.device_name, busy: false, roles: [] };
    row.busy = true;
    const role = ROLE_LABEL[r.role] ?? r.role;
    if (!row.roles.includes(role)) row.roles.push(role);
    rows.set(r.device_id, row);
  }
  return [...rows.values()].sort((a, b) => a.device.localeCompare(b.device));
}
