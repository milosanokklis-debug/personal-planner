import { randomUUID } from "node:crypto";
import { getDb, type Db } from "@/lib/db";
import { runSync as defaultSync } from "@/lib/integrations";
import { runPlanner as defaultPlanner } from "@/lib/planner";
import { plannerEnabled } from "@/lib/planner-flag";
import { wizardScope } from "@/lib/wizard/gate";
import { scanFeeds } from "@/lib/wizard/feeds";
import type { RunPlanner, RunSync, SchedulerUser, SyncResult } from "./contracts";

export type RunDeps = { runSync: RunSync; runPlanner: RunPlanner; db: Db; now: () => Date };

const STALE_MS = 30 * 60 * 1000;

/** Users whose trigger arrived while a run was in flight: exactly one follow-up run is queued. */
const pending = new Set<string>();
/** Users with a run in flight in this process; stale DB rows alone never queue a follow-up. */
const inflight = new Set<string>();

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function runForUser(
  user: SchedulerUser,
  trigger: "cron" | "manual",
  deps: Partial<RunDeps> = {},
): Promise<string> {
  const db = deps.db ?? getDb();
  const sync = deps.runSync ?? defaultSync;
  const plan = deps.runPlanner ?? defaultPlanner;
  const now = deps.now ?? (() => new Date());
  const id = randomUUID();
  const started = now();
  const cutoff = new Date(started.getTime() - STALE_MS).toISOString();
  db.prepare(
    "UPDATE agent_runs SET status='error', error='stale: marked by scheduler', finished_at=?, updated_at=? WHERE user_id=? AND status='running' AND started_at < ?",
  ).run(started.toISOString(), started.toISOString(), user.id, cutoff);
  const busy = db.prepare("SELECT 1 FROM agent_runs WHERE user_id=? AND status='running'").get(user.id);
  db.prepare(
    `INSERT INTO agent_runs(id,user_id,kind,"trigger",status,started_at,finished_at,summary) VALUES(?,?,'scheduled',?,?,?,?,?)`,
  ).run(id, user.id, trigger, busy ? "skipped" : "running", started.toISOString(),
    busy ? started.toISOString() : null, busy ? JSON.stringify({ reason: "already running" }) : null);
  if (busy) {
    if (inflight.has(user.id)) pending.add(user.id);
    return id;
  }
  inflight.add(user.id);

  const ctx = { runId: id, trigger, now: started, db };
  const errors: string[] = [];
  const step = async (fn: () => Promise<SyncResult>): Promise<SyncResult> => {
    try {
      const r = await fn();
      if (r.status === "error") errors.push(String(r.summary?.error ?? "step returned error"));
      return r;
    } catch (e) {
      errors.push(msg(e));
      return { status: "error", summary: { error: msg(e) } };
    }
  };
  let s: SyncResult = { status: "error" };
  let p: SyncResult = { status: "error" };
  let status = "error";
  try {
    s = await step(() => sync(user, ctx));
    await step(async () => { if (wizardScope(db, user.id).tasks) scanFeeds(db, user.id); return { status: "ok" }; });
    p = await step(() => plan(user, ctx));
    if (errors.length) status = "error";
    else if (s.status === "skipped" && p.status === "skipped") status = "skipped";
    else status = "ok";
  } finally {
    const end = now().toISOString();
    db.prepare("UPDATE agent_runs SET status=?, finished_at=?, error=?, summary=?, updated_at=? WHERE id=?")
      .run(status, end, errors.length ? errors.join("; ") : null, JSON.stringify({ sync: s, planner: p }), end, id);
    inflight.delete(user.id);
    if (pending.delete(user.id)) {
      void runForUser(user, trigger, deps).catch((e) => console.error(`follow-up run failed for ${user.id}:`, msg(e)));
    }
  }
  return id;
}

export async function runForAllUsers(trigger: "cron" | "manual"): Promise<void> {
  if (!plannerEnabled()) return;
  try {
    const users = getDb().prepare("SELECT id, email FROM users").all() as SchedulerUser[];
    for (const u of users) {
      try {
        await runForUser(u, trigger);
      } catch (e) {
        console.error(`scheduled run failed for ${u.id}:`, msg(e));
      }
    }
  } catch (e) {
    console.error("scheduler run failed:", msg(e));
  }
}
