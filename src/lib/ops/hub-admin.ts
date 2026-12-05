import type { AdminHealth, AdminUsage, DeviceUsage, UsageBy, UsageRange } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import { orMissing } from "./work-mode-usage";

/** The hub's admin reads (contract v3.41, person only); null: a hub before v3.41 (404). */
export const USAGE_BY: readonly UsageBy[] = ["agent", "role", "lane", "repo", "model", "project"];
export const USAGE_RANGES: readonly UsageRange[] = ["1d", "7d", "30d", "1y"];

// Resource budget (hub contract v3.45): /admin/usage reads a range of run rows, so each by:range is read at most every
// 5 minutes (24 combinations: at most 6,912 reads a day); /admin/health at most once a minute (1,440 a day).
const USAGE_EVERY_MS = 5 * 60_000;
const HEALTH_EVERY_MS = 60_000;
const cache = new Map<string, { at: number; value: unknown }>();

async function cached<T>(key: string, everyMs: number, now: number, path: string): Promise<HubResult<T | null>> {
  const hit = cache.get(key);
  if (hit && now - hit.at < everyMs) return { ok: true, value: hit.value as T | null };
  const r = await withHub((_c, send) => orMissing(send<T>("GET", path)));
  if (r.ok) cache.set(key, { at: now, value: r.value });
  return r;
}

export const loadAdminUsage = (by: UsageBy, range: UsageRange, now: number) =>
  cached<AdminUsage>(`usage:${by}:${range}`, USAGE_EVERY_MS, now, `/admin/usage?by=${by}&range=${range}`);

export const loadAdminHealth = (now: number) => cached<AdminHealth>("health", HEALTH_EVERY_MS, now, "/admin/health");

/** Every PC's Claude usage windows, all lanes; read once per page load. */
export const loadAllUsageWindows = () => withHub((c) => orMissing<DeviceUsage[]>(c.getUsageWindows()));
