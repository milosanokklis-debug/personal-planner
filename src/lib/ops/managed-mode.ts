import type { ManagedMode, ProjectMode } from "@ops-hub/client";
import { type HubFailure, type HubResult, withHub } from "./hub";
import { notFound } from "./kanban";

/** Whether AI-managed mode is ready to become the main one, and the default mode of new projects (hub v3.118). Server only. */
export type ManagedModeData = { managed: ManagedMode; readAt: string };

// Resource budget (ops-hub budget/d1-budget.json): the hub counts up to 2,500 rows per read, about 10 reads a day. So one read is
// kept for every tab, nothing polls, and Refresh reads at most once a minute. A failed read is not kept.
const KEEP_MS = 10 * 60_000;
export const REFRESH_MS = 60_000;
const DEFAULT_KEEP_MS = 24 * 60 * 60_000;

type Entry = { at: number; value: Promise<HubResult<ManagedMode>> };
// On globalThis: Next bundles each route and page apart. Not in the Kanban cache: every priority change drops that one.
const g = globalThis as unknown as { __opsManagedMode?: { entry?: Entry } };
const kept = (g.__opsManagedMode ??= {});

/** Also drops a read still under way: its answer goes to who asked and is not kept. */
export const dropManagedMode = () => void delete kept.entry;

/** The kept read when it is younger than `maxAgeMs`, else a new one. */
export async function loadManagedMode(maxAgeMs = KEEP_MS): Promise<{ ok: true; value: ManagedModeData } | { ok: false; reason: "old_hub" } | HubFailure> {
  if (!kept.entry || Date.now() - kept.entry.at >= maxAgeMs) kept.entry = { at: Date.now(), value: withHub((c) => c.getManagedMode()) };
  const { entry } = kept;
  const r = await entry.value;
  if (r.ok) return { ok: true, value: { managed: r.value, readAt: new Date(entry.at).toISOString() } };
  if (kept.entry === entry) dropManagedMode();
  return notFound(r) ? { ok: false, reason: "old_hub" } : r;
}

/**
 * The mode a new project starts with; classic when it cannot be read. A day-old read will do: the owner changes the default only
 * here, and that drops the read. So opening the New project form does not make the hub count again.
 */
export async function loadDefaultMode(): Promise<ProjectMode> {
  const r = await loadManagedMode(DEFAULT_KEEP_MS);
  return r.ok && r.value.managed.default_mode === "managed" ? "managed" : "classic";
}
