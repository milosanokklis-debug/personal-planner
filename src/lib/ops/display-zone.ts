import type { Db } from "@/lib/db";
import { PrefsCorruptError } from "@/lib/agent/assistant";
import { DEFAULT_ZONE, isZone } from "./zone";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** The stored prefs with their `ops` part; null when either is not a JSON object. */
function readPrefs(db: Db, userId: string): { prefs: Json; ops: Json } | null {
  const row = db.prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(userId) as { prefs: string } | undefined;
  try {
    const prefs: unknown = JSON.parse(row?.prefs || "{}");
    if (!isObject(prefs)) return null;
    const ops = prefs.ops ?? {};
    return isObject(ops) ? { prefs, ops } : null;
  } catch {
    return null;
  }
}

/** The zone the user reads Work Mode in (prefs.ops.displayTimezone); not the planner's `timezone` and not the hub's. */
export function readDisplayZone(db: Db, userId: string): string {
  const zone = readPrefs(db, userId)?.ops.displayTimezone;
  return isZone(zone) ? zone : DEFAULT_ZONE;
}

/** Sets that one key; throws PrefsCorruptError rather than write over prefs it cannot read. */
export function saveDisplayZone(db: Db, userId: string, zone: string): void {
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(lower(hex(randomblob(16))),?)").run(userId);
    const stored = readPrefs(db, userId);
    if (!stored) throw new PrefsCorruptError();
    const prefs = { ...stored.prefs, ops: { ...stored.ops, displayTimezone: zone } };
    db.prepare("UPDATE user_settings SET prefs=?, updated_at=? WHERE user_id=?").run(JSON.stringify(prefs), new Date().toISOString(), userId);
  })();
}
