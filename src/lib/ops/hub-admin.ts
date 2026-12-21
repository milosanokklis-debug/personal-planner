import type { AdminHealth, AdminUsage, Auditor, AuditorKey, AuditorPatch, AuditorsResponse, DeviceUsage, FindingsResponse, Job, SweepReport, UsageBy, UsageRange } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import { orMissing } from "./work-mode-usage";

/** Hub v3.91: today's largest D1 readers (`loop:<name>` or `route:<METHOD> <pattern>`) on /admin/usage `d1.top`. */
export type D1Key = { key: string; rows_read: number; rows_written: number; calls: number };
/** /admin/usage `d1`; `top` is absent from a hub before v3.91. */
export type HubD1 = NonNullable<AdminUsage["d1"]> & { top?: D1Key[] };

/** The hub's admin reads (contract v3.41, person only); null: a hub before v3.41 (404). */

// Resource budget (hub contract v3.45): /admin/usage reads a range of run rows, so each by:range is read at most every
// 5 minutes (24 combinations: at most 6,912 reads a day); /admin/health at most once a minute (1,440 a day). An old
// hub's 404 reads no rows and is not cached.
// Auditors (contract v3.42): /admin/auditors (3 rows), /admin/findings (at most 200 findings with their notes, per
// auditor filter: 4 keys) and /admin/sweeps?limit=50 are read at most once a minute each, only on a page load or a
// filter change (no poll): at most 6 x 1,440 = 8,640 reads a day, about 1.2M rows in the worst case of a page reloaded
// every minute all day, about 300 rows per page view in practice. Hub v3.82: each finding carries its proof (at most
// 4000 characters) in the same row, so a findings read is larger (at most about 800 KB) but reads no more rows. A successful PATCH drops the cached auditors.
const USAGE_EVERY_MS = 5 * 60_000;
const HEALTH_EVERY_MS = 60_000;
const AUDITORS_EVERY_MS = 60_000;
// On globalThis: Next bundles each route and page apart, and a PATCH route must drop the page's cached auditors too.
const g = globalThis as unknown as { __opsHubAdminCache?: Map<string, { at: number; value: unknown }> };
const cache = (g.__opsHubAdminCache ??= new Map());

async function cached<T>(key: string, everyMs: number, now: number, path: string): Promise<HubResult<T | null>> {
  const hit = cache.get(key);
  if (hit && now - hit.at < everyMs) return { ok: true, value: hit.value as T };
  const r = await withHub((_c, send) => orMissing(send<T>("GET", path)));
  if (r.ok && r.value !== null) cache.set(key, { at: now, value: r.value });
  return r;
}

export const loadAdminUsage = (by: UsageBy, range: UsageRange, now: number) =>
  cached<AdminUsage>(`usage:${by}:${range}`, USAGE_EVERY_MS, now, `/admin/usage?by=${by}&range=${range}`);

export const loadAdminHealth = (now: number) => cached<AdminHealth>("health", HEALTH_EVERY_MS, now, "/admin/health");

/** Every PC's Claude usage windows, all lanes; read once per page load. */
export const loadAllUsageWindows = () => withHub((c) => orMissing<DeviceUsage[]>(c.getUsageWindows()));

export const loadAuditors = (now: number) => cached<AuditorsResponse>("auditors", AUDITORS_EVERY_MS, now, "/admin/auditors");

/** The newest findings (at most 200), of one auditor or of all; with their fix jobs and the target notes. */
export const loadFindings = (auditor: AuditorKey | null, now: number) =>
  cached<FindingsResponse>(`findings:${auditor ?? ""}`, AUDITORS_EVERY_MS, now, `/admin/findings${auditor ? `?auditor=${auditor}` : ""}`);

/** The newest 50 sweep reports of every device. */
export const loadSweeps = (now: number) => cached<{ sweeps: SweepReport[] }>("sweeps", AUDITORS_EVERY_MS, now, "/admin/sweeps?limit=50");

async function auditorWrite<T>(path: string, body: unknown, ownerFrom: Request, method = "PATCH"): Promise<HubResult<T>> {
  const r = await withHub((_c, send) => send<T>(method, path, body), { ownerFrom });
  if (r.ok) cache.delete("auditors");
  return r;
}

/** The owner turns one auditor on or off, sets its cadence or starts a run; the hub answers that auditor. */
export const patchAuditor = (key: AuditorKey, patch: AuditorPatch, ownerFrom: Request) =>
  auditorWrite<Auditor>(`/admin/auditors/${key}`, patch, ownerFrom);

/** Hub v3.49: the owner starts a one-shot test run of one auditor on one target; the hub answers the new job. */
export const postAuditorTest = (key: AuditorKey, target: string, ownerFrom: Request) =>
  auditorWrite<Job>(`/admin/auditors/${key}/test`, { target }, ownerFrom, "POST");

/** The owner pauses (true) or resumes every auditor; the hub answers the full list. */
export const setKillSwitch = (on: boolean, ownerFrom: Request) =>
  auditorWrite<AuditorsResponse>("/admin/auditors", { kill_switch: on }, ownerFrom);
