import type { Device, DeviceInput, Lane } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import { LANES, deviceStale } from "./labels";

export { deviceStale };
export type DeviceView = Device & { stale: boolean };

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

/** public_key is base64 of the raw 32-byte Ed25519 key, as `ops-hub keygen` prints it. */
export function validateDevice(b: Record<string, unknown>): Valid<DeviceInput> {
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!name || name.length > 100) return { ok: false, error: "name is required (at most 100 characters)" };
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal, work or hub" };
  const key = typeof b.public_key === "string" ? b.public_key.trim() : "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(key)) // 43 base64 chars + "=" is exactly 32 bytes
    return { ok: false, error: "public_key must be the base64 of a 32-byte Ed25519 public key" };
  return { ok: true, value: { name, lane: b.lane as Lane, public_key: key } };
}

export async function loadDevices(now: number = Date.now()): Promise<HubResult<DeviceView[]>> {
  const r = await withHub((c) => c.listDevices());
  return r.ok ? { ok: true, value: r.value.map((d) => ({ ...d, stale: deviceStale(d, now) })) } : r;
}
