import type { Db } from "@/lib/db";
import { DEFAULT_GOALS, validateGoals, type ScheduleGoals } from "./goals-shape";

export * from "./goals-shape";

function readPrefs(db: Db, userId: string): Record<string, unknown> {
  const row = db.prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(userId) as { prefs: string } | undefined;
  try {
    const p = JSON.parse(row?.prefs || "{}");
    return p && typeof p === "object" && !Array.isArray(p) ? p : {};
  } catch {
    return {};
  }
}

/** The saved goals (prefs.ops.schedule), or the defaults when none or invalid are stored. */
export function readGoals(db: Db, userId: string): ScheduleGoals {
  const ops = readPrefs(db, userId).ops as Record<string, unknown> | undefined;
  const v = ops?.schedule ? validateGoals(ops.schedule) : null;
  return v?.ok ? v.value : structuredClone(DEFAULT_GOALS);
}

/** Read-modify-write of prefs.ops.schedule only; every other prefs key is kept. */
export function saveGoals(db: Db, userId: string, goals: ScheduleGoals): void {
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(lower(hex(randomblob(16))),?)").run(userId);
    const p = readPrefs(db, userId);
    const ops = p.ops && typeof p.ops === "object" && !Array.isArray(p.ops) ? (p.ops as Record<string, unknown>) : {};
    p.ops = { ...ops, schedule: goals };
    db.prepare("UPDATE user_settings SET prefs=?, updated_at=? WHERE user_id=?").run(JSON.stringify(p), new Date().toISOString(), userId);
  })();
}
