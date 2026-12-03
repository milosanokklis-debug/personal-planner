import type { Settings } from "@ops-hub/client";
import type { Db } from "@/lib/db";
import { clearState, getState, setState } from "./owner";
import { PROJECT_CAPS, SPEECH_ENGINES, THRESHOLDS, type SpeechEngine } from "./settings-shape";

/** PC permission switches (hub contract v3.11). The vendored client predates them; an older hub omits them. */
export const DEVICE_PERMISSIONS = ["device_answer_personal", "device_self_approve"] as const;
export type DevicePermissions = Partial<Record<(typeof DEVICE_PERMISSIONS)[number], boolean>>;

/** The hub settings the site edits. timezone, replan_url and email_to stay as they are on the hub. */
export type HubSettingsPatch = Partial<Pick<Settings, "summary_time" | "checkin_time" | "quiet_hours" | "warn_due_within_hours" | "intake_stale_hours" | "heartbeat_stale_min" | keyof typeof PROJECT_CAPS>> & DevicePermissions;
type Valid = { ok: true; hub: HubSettingsPatch; speech?: SpeechEngine | null } | { ok: false; field: string };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const KEY = "speech_engine";

/** Checks a PUT body. Unknown fields are ignored; a field that is present must be valid. */
export function validateSettings(b: Record<string, unknown>): Valid {
  const hub: HubSettingsPatch = {};
  for (const f of ["summary_time", "checkin_time"] as const) {
    if (b[f] === undefined) continue;
    if (typeof b[f] !== "string" || !HHMM.test(b[f])) return { ok: false, field: f };
    hub[f] = b[f];
  }
  if (b.quiet_hours !== undefined) {
    const q = b.quiet_hours as { start?: unknown; end?: unknown } | null;
    if (!q || typeof q !== "object" || typeof q.start !== "string" || typeof q.end !== "string" || !HHMM.test(q.start) || !HHMM.test(q.end))
      return { ok: false, field: "quiet_hours" };
    hub.quiet_hours = { start: q.start, end: q.end };
  }
  const ranges = { ...THRESHOLDS, ...PROJECT_CAPS };
  for (const [f, [min, max]] of Object.entries(ranges) as [keyof typeof ranges, readonly [number, number]][]) {
    const v = b[f];
    if (v === undefined) continue;
    if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return { ok: false, field: f };
    hub[f] = v;
  }
  for (const f of DEVICE_PERMISSIONS) {
    if (b[f] === undefined) continue;
    if (typeof b[f] !== "boolean") return { ok: false, field: f };
    hub[f] = b[f];
  }
  if (b.speech_engine === undefined) return { ok: true, hub };
  if (b.speech_engine !== null && !SPEECH_ENGINES.includes(b.speech_engine as SpeechEngine)) return { ok: false, field: "speech_engine" };
  return { ok: true, hub, speech: b.speech_engine as SpeechEngine | null };
}

/** The speech engine chat messages ask the concierge for; null means the concierge's default. */
export function speechEngineOf(db: Db, userId: string): SpeechEngine | null {
  const v = getState(db, userId, KEY);
  return SPEECH_ENGINES.includes(v as SpeechEngine) ? (v as SpeechEngine) : null;
}

export function saveSpeechEngine(db: Db, userId: string, v: SpeechEngine | null): void {
  if (v) setState(db, userId, KEY, v);
  else clearState(db, userId, KEY);
}
