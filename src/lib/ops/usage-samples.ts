import type { UsageState } from "@ops-hub/client";
import type { Db } from "@/lib/db";
import type { UsageSample } from "./work-mode-stats";

/** A sample is written when a lane's state changes, or when the last one is this old. */
export const RESAMPLE_MS = 15 * 60_000;
/** Samples older than this are dropped (the chart shows at most a week). */
const KEEP_MS = 30 * 86_400_000;

/** Stores the hub's current quota states. Returns how many samples were written. */
export function recordUsage(db: Db, states: UsageState[], now: Date): number {
  const last = db.prepare("SELECT state, sampled_at FROM ops_usage_samples WHERE lane=? ORDER BY sampled_at DESC, id DESC LIMIT 1");
  const insert = db.prepare("INSERT INTO ops_usage_samples(lane, state, sampled_at) VALUES(?,?,?)");
  let written = 0;
  db.transaction(() => {
    for (const s of states) {
      if ((s.lane !== "work" && s.lane !== "personal") || (s.state !== "ok" && s.state !== "near_limit")) continue;
      const prev = last.get(s.lane) as { state: string; sampled_at: string } | undefined;
      if (prev && prev.state === s.state && now.getTime() - Date.parse(prev.sampled_at) < RESAMPLE_MS) continue;
      insert.run(s.lane, s.state, now.toISOString());
      written++;
    }
    db.prepare("DELETE FROM ops_usage_samples WHERE sampled_at < ?").run(new Date(now.getTime() - KEEP_MS).toISOString());
  })();
  return written;
}

/** Samples since `since` (oldest first), plus the one just before it so the first band starts at the window edge. */
export function listUsageSamples(db: Db, since: Date): UsageSample[] {
  const iso = since.toISOString();
  return db.prepare(
    `SELECT lane, state, sampled_at FROM (
       SELECT lane, state, sampled_at, id FROM ops_usage_samples WHERE sampled_at >= ?
       UNION
       SELECT lane, state, sampled_at, id FROM (SELECT * FROM ops_usage_samples WHERE lane='work' AND sampled_at < ? ORDER BY sampled_at DESC, id DESC LIMIT 1)
       UNION
       SELECT lane, state, sampled_at, id FROM (SELECT * FROM ops_usage_samples WHERE lane='personal' AND sampled_at < ? ORDER BY sampled_at DESC, id DESC LIMIT 1)
     ) ORDER BY sampled_at, id`,
  ).all(iso, iso, iso) as UsageSample[];
}

/** When sampling started (the oldest sample kept), or null. */
export const firstUsageSample = (db: Db): string | null =>
  (db.prepare("SELECT MIN(sampled_at) AS at FROM ops_usage_samples").get() as { at: string | null }).at;
