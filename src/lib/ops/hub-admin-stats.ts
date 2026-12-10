import type { AdminHealth, AdminUsage, AuditorKey, Cadence, FindingsResponse, SweepReport, TargetNote, UsageBy, UsageRange } from "@ops-hub/client";

/** Pure views of the hub's admin answers (client-safe: no server imports). */

const DAY_MS = 86_400_000;
const RANGE_DAYS: Record<UsageRange, number> = { "1d": 1, "7d": 7, "30d": 30, "1y": 365 };
export const NONE = "(none)";
export const USAGE_BY: readonly UsageBy[] = ["agent", "role", "lane", "repo", "model", "project"];
export const USAGE_RANGES: readonly UsageRange[] = ["1d", "7d", "30d", "1y"];
export const AUDITOR_KEYS: readonly AuditorKey[] = ["agent-audit", "agent-improver", "hub-audit", "hub-improver", "lane-sweep"];
/** Hub v3.49: the auditors that take a one-shot test run on one target (lane-sweep's targets are devices). */
export const TEST_RUN_KEYS: readonly AuditorKey[] = ["agent-audit", "agent-improver", "hub-audit", "hub-improver"];
export const CADENCES: readonly Cadence[] = ["hourly", "daily", "weekly", "monthly"];

/** Every UTC day of the answer's range, oldest first, from `since_day`. */
export function windowDays(u: AdminUsage): string[] {
  const start = Date.parse(`${u.since_day}T00:00:00Z`);
  return Array.from({ length: RANGE_DAYS[u.range] }, (_, i) => new Date(start + i * DAY_MS).toISOString().slice(0, 10));
}

/** Daily cost over `windowDays`, of one key, or of all keys when `key` is undefined. */
export function dailyCost(u: AdminUsage, key?: string | null): number[] {
  const at = new Map(windowDays(u).map((d, i) => [d, i]));
  const out = new Array<number>(at.size).fill(0);
  for (const d of u.days) {
    const i = at.get(d.day);
    if (i !== undefined && (key === undefined || d.key === key)) out[i] += d.cost_usd;
  }
  return out;
}

/** At most `max` evenly spaced points, oldest first, always ending on the newest (a week of heartbeats is ~2,000). */
export function sample<T>(xs: T[], max = 168): T[] {
  if (xs.length <= max) return xs;
  return Array.from({ length: max }, (_, i) => xs[Math.floor(((i + 1) * xs.length) / max) - 1]);
}

export type AgentStat = {
  label: string; runs: number; costUsd: number; tokens: number; turns: number;
  /** (runs - failures) / runs; null with no runs. */
  successRate: number | null;
  minPerRun: number | null;
  trend: number[];
};

export function agentRows(u: AdminUsage): AgentStat[] {
  return u.rows.map((r) => ({
    label: r.key ?? NONE,
    runs: r.runs,
    costUsd: r.cost_usd,
    tokens: r.tokens,
    turns: r.num_turns,
    successRate: r.runs ? (r.runs - r.failures) / r.runs : null,
    minPerRun: r.runs ? r.duration_ms / r.runs / 60_000 : null,
    trend: dailyCost(u, r.key),
  }));
}

export type HealthTone = "green" | "amber" | "red";
export const HEALTH_GROUPS = ["Cron", "Devices", "Timers", "Outbox", "Feeds", "CI", "Auditors"] as const;
export type HealthGroup = (typeof HEALTH_GROUPS)[number];
export type HealthPart = { group: HealthGroup; name: string; tone: HealthTone; reason: string };

const RANK: Record<HealthTone, number> = { green: 0, amber: 1, red: 2 };
const minutes = (iso: string, now: number) => Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
const age = (min: number) => (min < 120 ? `${min} min ago` : `${Math.round(min / 60)} h ago`);

/** An age check: red past `redMin`, amber past `amberMin`; the reason names the threshold. */
function byAge(what: string, iso: string | null, now: number, amberMin: number, redMin: number | null): { tone: HealthTone; reason: string } {
  if (iso === null) return { tone: redMin === null ? "amber" : "red", reason: `${what}: never` };
  const m = minutes(iso, now);
  const unit = (v: number) => (v >= 120 ? `${v / 60} h` : `${v} min`);
  if (redMin !== null && m > redMin) return { tone: "red", reason: `${what} ${age(m)} (over ${unit(redMin)})` };
  if (m > amberMin) return { tone: "amber", reason: `${what} ${age(m)} (over ${unit(amberMin)})` };
  return { tone: "green", reason: `${what} ${age(m)}` };
}

/** One red/amber/green row per part of the hub, grouped in `HEALTH_GROUPS` order. */
export function healthParts(h: AdminHealth, now: number): HealthPart[] {
  const parts: HealthPart[] = [{ group: "Cron", name: "cron", ...byAge("last run", h.cron.last_run_at, now, 5, 15) }];
  for (const d of h.devices) {
    const checks = [byAge("heartbeat", d.last_heartbeat_at, now, 10, 30)];
    const m = d.metrics;
    if (m?.disk_free_gb != null && m.disk_free_gb < 15) checks.push({ tone: "amber", reason: `disk free ${m.disk_free_gb} GB (under 15 GB)` });
    if (m?.swap_pct != null && m.swap_pct > 50) checks.push({ tone: "amber", reason: `swap ${Math.round(m.swap_pct)}% (over 50%)` });
    const tone = checks.reduce<HealthTone>((t, c) => (RANK[c.tone] > RANK[t] ? c.tone : t), "green");
    parts.push({ group: "Devices", name: d.name, tone, reason: checks.filter((c) => c.tone === tone).map((c) => c.reason).join("; ") });
  }
  for (const d of h.devices) {
    for (const [timer, at] of Object.entries(d.timers ?? {})) parts.push({ group: "Timers", name: `${d.name} ${timer}`, ...byAge("last ran", at, now, 26 * 60, null) });
  }
  const pending = `${h.outbox.pending} pending`;
  const oldest = h.outbox.oldest_at === null ? null : byAge("oldest", h.outbox.oldest_at, now, 15, 60);
  parts.push({ group: "Outbox", name: "outbox", tone: oldest?.tone ?? "green", reason: oldest ? `${pending}, ${oldest.reason}` : pending });
  for (const f of h.feeds) {
    const failing = f.last_error_at !== null && (f.last_success_at === null || Date.parse(f.last_error_at) > Date.parse(f.last_success_at));
    parts.push({
      group: "Feeds", name: `${f.device_name} ${f.feed}`, tone: failing ? "red" : "green",
      reason: failing ? `last error after last success: ${f.last_error ?? "no message"}` : f.last_success_at ? `last success ${age(minutes(f.last_success_at, now))}` : "no run yet",
    });
  }
  for (const c of h.ci) parts.push({ group: "CI", name: `${c.repo} ${c.workflow}`, tone: c.red ? "red" : "green", reason: c.conclusion ?? "running" });
  for (const a of h.auditors) {
    const bad = a.last_outcome === "error" || a.last_outcome === "killed";
    parts.push({ group: "Auditors", name: a.agent ?? NONE, tone: bad ? "red" : "green", reason: `${a.last_outcome ?? "no outcome"}, ${age(minutes(a.last_run_at, now))}` });
  }
  return parts;
}

/** "owner/repo#n" for a GitHub pull request URL; the URL itself otherwise. */
export function prLabel(url: string): string {
  const m = url.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/);
  return m ? `${m[1]}#${m[2]}` : url;
}

export type FindingRow = FindingsResponse["findings"][number];

/** Findings grouped by target, in the order of each target's newest finding; targets with only notes come last. */
export function findingGroups(r: FindingsResponse): { target: string; notes: TargetNote[]; findings: FindingRow[] }[] {
  const groups = new Map<string, { target: string; notes: TargetNote[]; findings: FindingRow[] }>();
  const group = (target: string) => groups.get(target) ?? groups.set(target, { target, notes: [], findings: [] }).get(target)!;
  for (const f of r.findings) group(f.target).findings.push(f);
  for (const n of r.target_notes) group(n.target).notes.push(n);
  return [...groups.values()];
}

/** MB freed by real (not dry-run) sweeps since `days` before `now`. */
export function freedMbSince(sweeps: SweepReport[], now: number, days: number): number {
  const since = now - days * DAY_MS;
  return sweeps.reduce((s, w) => (!w.dry_run && Date.parse(w.created_at) >= since ? s + (w.freed_mb ?? 0) : s), 0);
}
