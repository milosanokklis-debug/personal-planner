import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import type { SchedulerUser } from "@/lib/scheduler/contracts";

const STALE_MS = 30 * 60 * 1000;
const state = new Map<string, { running: boolean; days: Set<string> }>();

/**
 * Replan just these dates in the background. One run per user at a time: dates asked for meanwhile are queued and
 * replanned together afterwards. Skipped while a scheduler run is already in progress (it picks answers up itself).
 */
export function scheduleReplan(user: SchedulerUser, days: string[]): void {
  if (!days.length) return;
  const s = state.get(user.id) ?? { running: false, days: new Set<string>() };
  state.set(user.id, s);
  for (const d of days) s.days.add(d);
  drain(user, s, 0);
}

/** Replans these dates now, recording an agent_runs row. */
export async function runReplan(user: SchedulerUser, days: string[], now: Date = new Date()): Promise<void> {
  const db = getDb();
  const id = randomUUID();
  db.prepare(`INSERT INTO agent_runs(id,user_id,kind,"trigger",status,started_at) VALUES(?,?,'scheduled','manual','running',?)`)
    .run(id, user.id, now.toISOString());
  let status = "error";
  let summary: unknown = {};
  try {
    const r = await runPlanner(user, { runId: id, trigger: "manual", now, db }, { days });
    status = r.status === "error" ? "error" : "ok";
    summary = { planner: r };
  } catch (e) {
    summary = { error: e instanceof Error ? e.message : String(e) };
  } finally {
    const end = new Date().toISOString();
    db.prepare("UPDATE agent_runs SET status=?, finished_at=?, summary=?, updated_at=? WHERE id=?").run(status, end, JSON.stringify(summary), end, id);
  }
}

const RETRY_MS = 30_000;
const MAX_RETRIES = 6;

function drain(user: SchedulerUser, s: { running: boolean; days: Set<string> }, attempt: number): void {
  if (s.running || !s.days.size) return;
  s.running = true;
  void (async () => {
    try {
      while (s.days.size) {
        const batch = [...s.days].sort();
        s.days.clear();
        const db = getDb();
        const now = new Date();
        const busy = db.prepare("SELECT 1 FROM agent_runs WHERE user_id=? AND status='running' AND started_at > ?")
          .get(user.id, new Date(now.getTime() - STALE_MS).toISOString());
        if (busy) {
          // Keep the days queued and try again once the running scheduler run has had time to finish.
          for (const d of batch) s.days.add(d);
          if (attempt < MAX_RETRIES) setTimeout(() => drain(user, s, attempt + 1), RETRY_MS).unref?.();
          else console.error("replan: scheduler run still busy, days left queued for the next replan", batch);
          break;
        }
        await runReplan(user, batch, now);
      }
    } catch (e) {
      console.error("replan failed", e);
    } finally {
      s.running = false;
    }
  })();
}
