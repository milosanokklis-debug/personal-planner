import type { Command, UpdateResult } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import type { Lane } from "./lane";

/** The last kit update pass of one device. `failure`: the first failing line, as text (hub output, never markup). */
export type KitUpdate = { device: string; at: string; status: UpdateResult["status"]; failure: string | null };

// Budget: 2 hub reads (GET /updates and GET /commands, each capped at 100 rows by the hub) per lane per minute at most.
const CACHE_MS = 60_000;
const cache = new Map<Lane, { at: number; value: KitUpdate[] }>();

const isUpdateResult = (r: Command["result"]): r is UpdateResult => !!r && "status" in r && "finished_at" in r;

function failure(r: UpdateResult): string | null {
  const repo = r.repos.find((x) => x.result !== "updated" && x.result !== "current");
  if (repo) return `${repo.path} ${repo.result}: ${repo.detail}${repo.fix ? `; fix: ${repo.fix}` : ""}`;
  const step = r.steps.find((s) => s.result === "failed");
  if (step) return `step ${step.name} failed: ${step.detail}`;
  return r.status === "failed" ? r.summary : null;
}

/** Per device name, the newer of its last `POST /d/v1/updates` result and its last done update command. */
export async function latestKitUpdates(lane: Lane, now = Date.now()): Promise<HubResult<KitUpdate[]>> {
  const hit = cache.get(lane);
  if (hit && now - hit.at < CACHE_MS) return { ok: true, value: hit.value };
  const r = await withHub(async (c) => {
    const [updates, commands] = await Promise.all([c.listUpdates({ lane }), c.listCommands({ lane })]);
    return [
      ...updates.map((u) => ({ device: u.device_name, result: u.result })),
      ...commands.flatMap((x) => (x.kind === "update" && x.state === "done" && isUpdateResult(x.result) ? [{ device: x.device_name ?? x.device_id, result: x.result }] : [])),
    ];
  });
  if (!r.ok) return r;
  const last = new Map<string, UpdateResult>();
  for (const { device, result } of r.value) {
    const seen = last.get(device);
    if (!seen || result.finished_at > seen.finished_at) last.set(device, result);
  }
  const value = [...last].sort(([a], [b]) => a.localeCompare(b)).map(([device, x]) => ({ device, at: x.finished_at, status: x.status, failure: failure(x) }));
  cache.set(lane, { at: now, value });
  return { ok: true, value };
}

const EASTERN = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });

/** "Dec 9, 4:56 PM EST" (EDT in summer). */
export const formatEastern = (iso: string) => EASTERN.format(new Date(iso)).replace(" at ", ", ");
