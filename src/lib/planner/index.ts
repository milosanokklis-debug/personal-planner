import { randomUUID } from "node:crypto";
import * as integrations from "@/lib/integrations";
import { runClaude } from "@/lib/agent/cli";
import type { Db } from "@/lib/db";
import { proposeMemories } from "@/lib/memory";
import type { PlannerResult, RunContext, RunPlanner, SchedulerUser } from "@/lib/scheduler/contracts";
import { applyDeterministic, applyPlan, type Dropped } from "./apply";
import { changeHash, loadContext, loadLive, loadPeriods, loadSettings } from "./context";
import { planDeterministic } from "./deterministic";
import { freeSlots } from "./slots";
import { buildNextWeek, weekInfo } from "./weekly";

type State = { snapshot: string; last_weekly_week: string | null };

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

function saveState(db: Db, userId: string, now: Date, hash: string, week: string | null) {
  db.prepare(
    `INSERT INTO planner_state(id,user_id,snapshot,last_run_at,last_weekly_week) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id) DO UPDATE SET snapshot = excluded.snapshot, last_run_at = excluded.last_run_at,
       last_weekly_week = COALESCE(excluded.last_weekly_week, planner_state.last_weekly_week),
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
  ).run(randomUUID(), userId, JSON.stringify({ hash }), now.toISOString(), week);
}

async function plan(user: SchedulerUser, ctx: RunContext): Promise<PlannerResult> {
  const { db, now } = ctx;
  const uid = user.id;
  const boundaries = loadSettings(db, uid);
  const tz = boundaries.tz;
  const state = db.prepare("SELECT snapshot, last_weekly_week FROM planner_state WHERE user_id = ?").get(uid) as State | undefined;
  let prevHash: string | null = null;
  try {
    prevHash = (JSON.parse(state?.snapshot ?? "{}") as { hash?: string }).hash ?? null;
  } catch {
    /* no previous snapshot */
  }
  const w = weekInfo(now, tz);
  const lastWeek = state?.last_weekly_week ?? null;
  // A never-built user is only due at the weekly moment (Monday or after Sunday 18:00), not on any mid-week first run.
  const weeklyDue = lastWeek === null ? !w.catchUp || w.isMonday : lastWeek < w.targetMonday;
  if (!weeklyDue && prevHash !== null && prevHash === changeHash(db, uid)) {
    return { status: "skipped", summary: { reason: "no changes" } };
  }

  const warnings: string[] = [];
  let mode: "patch" | "weekly" = "patch";
  if (weeklyDue) {
    mode = "weekly";
    const periods = loadPeriods(db, uid);
    const events = db
      .prepare(`SELECT "start", "end", all_day FROM events WHERE user_id = ? AND "end" >= ? AND "start" < ?`)
      .all(uid, new Date(w.targetStart).toISOString(), new Date(w.targetEnd).toISOString()) as { start: string; end: string; all_day: number }[];
    warnings.push(...buildNextWeek(db, uid, now, w, tz, boundaries, periods, events).warnings);
  }
  const c = loadContext(db, uid, now, boundaries, w.targetEnd);
  const hashAtLoad = changeHash(db, uid);

  let agent: "ok" | "fallback" = "fallback";
  let added = 0;
  let moved = 0;
  let dropped: Dropped[] = [];
  const r = await runClaude({ context: c.agentJson });
  const hashNow = changeHash(db, uid);
  if (r.ok) {
    agent = "ok";
    const a = applyPlan(db, uid, now, c, r.plan);
    ({ added, moved, dropped } = a);
    if (r.plan.memories.length) proposeMemories(db, uid, r.plan.memories);
  } else {
    warnings.push("agent unavailable or returned invalid output; used the deterministic plan");
    const live = loadLive(db, uid, now, Date.parse(c.to), true);
    const slots = freeSlots({
      from: c.from, to: c.to, tz, events: live.events, boundaries, periods: c.periods,
      fixedSessions: live.sessions.filter((s) => s.status !== "skipped"),
    });
    const out = planDeterministic({
      goals: live.goals.filter((g) => g.duration_min !== null).map((g) => ({ ...g, duration_min: g.duration_min as number })),
      slots,
      existingSessions: live.sessions.filter((s) => s.status !== "skipped"),
      periods: c.periods,
      now: c.from,
      tz,
    });
    added = applyDeterministic(db, uid, out.sessions, now);
    for (const u of out.unplaced) dropped.push({ op: "plan", reason: u.reason });
  }

  const savedHash = hashNow === hashAtLoad ? changeHash(db, uid) : "stale-during-run";
  const written = await writeSessions(user, ctx, c.from, c.to);
  if (written) warnings.push(written);

  saveState(db, uid, now, savedHash, weeklyDue ? w.targetMonday : null);
  return {
    status: "ok",
    summary: {
      mode, agent, ...(agent === "fallback" ? { fallback: true } : {}), added, moved,
      dropped: dropped.map((d) => ({ reason: d.reason })), warnings,
    },
  };
}

async function writeSessions(user: SchedulerUser, ctx: RunContext, from: string, to: string): Promise<string | null> {
  let fn: unknown;
  try {
    fn = Reflect.get(integrations, "writePlannedSessions");
  } catch {
    fn = undefined; // strict module mocks throw on a missing export
  }
  if (typeof fn !== "function") return "writePlannedSessions is not available; calendar write skipped";
  const rows = ctx.db
    .prepare(
      `SELECT id, title, "start", "end" FROM planned_sessions WHERE user_id = ? AND status != 'skipped' AND "end" > ? AND "start" < ? ORDER BY "start", id`,
    )
    .all(user.id, from, to) as { id: string; title: string; start: string; end: string }[];
  try {
    const res = (await fn(user, rows, ctx)) as { errors?: unknown } | undefined;
    if (res && Array.isArray(res.errors) && res.errors.length) {
      return `writePlannedSessions reported ${res.errors.length} error(s): ${res.errors.slice(0, 3).join("; ").slice(0, 300)}`;
    }
    return null;
  } catch (e) {
    return `writePlannedSessions failed: ${msg(e).slice(0, 300)}`;
  }
}

export const runPlanner: RunPlanner = async (user, ctx) => {
  try {
    return await plan(user, ctx);
  } catch (e) {
    return { status: "error", summary: { error: msg(e).slice(0, 300) } };
  }
};
