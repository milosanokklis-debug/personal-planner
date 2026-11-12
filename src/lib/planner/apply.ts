import { randomUUID } from "node:crypto";
import type { Plan } from "@/lib/agent/cli";
import type { Db } from "@/lib/db";
import { etDay } from "@/lib/streaks/logic";
import { loadLive, type PlannerContext } from "./context";
import { freeSlots, parseInstant } from "./slots";
import { isAnchorKind } from "./weekly";

export type Dropped = { reason: string; op: string };
export type ApplyResult = { added: number; moved: number; dropped: Dropped[] };

type Cur = { id: string; goal_id: string | null; start: string; end: string; status: string; locked: number; source: string; updated_at: string };
/** Shared guard: a planner-owned, unlocked, planned/moved, future session unchanged since the snapshot. */
const OWNED_GUARD = `WHERE id = ? AND user_id = ? AND locked = 0 AND source IN ('agent','deterministic') AND status IN ('planned','moved') AND "start" > ? AND updated_at = ?`;
const RESTRICTED = new Set(["homework", "class", "work", "study", "job"]);

/** Agent-supplied time as a canonical UTC ISO string, or null when it does not parse. */
function instant(v: string): string | null {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function explainerFor(title: string, reason: string): string {
  const t = `${title.slice(0, 200)}: work on this now because ${reason}.`;
  return t.length <= 500 ? t : `${t.slice(0, 499)}.`;
}

export function applyPlan(db: Db, userId: string, now: Date, c: PlannerContext, plan: Plan): ApplyResult {
  const dropped: Dropped[] = [];
  let added = 0;
  let moved = 0;
  const nowMs = now.getTime();
  const toMs = Date.parse(c.to);
  let goalKind = new Map<string, string>();
  let goalTitle = new Map<string, string>();
  const cur = new Map<string, Cur>();
  const snapUpdated = new Map(c.sessions.map((x) => [x.id, x.updated_at]));
  let events = c.events;
  const periods = c.periods.map((p) => ({ kind: p.kind, s: parseInstant(p.start, c.tz), e: parseInstant(p.end, c.tz, true) }));
  const drop = (op: string, reason: string) => dropped.push({ op, reason });

  const movable = (s: Cur): string | null => {
    if (s.locked) return "session is locked";
    if (s.source !== "agent" && s.source !== "deterministic") return "session is not planner-owned";
    if (s.status !== "planned" && s.status !== "moved") return `session is ${s.status}`;
    const st = Date.parse(s.start);
    if (!(st > nowMs)) return "session is in the past";
    if (st >= toMs) return "session is outside the plan window";
    if (s.goal_id && isAnchorKind(goalKind.get(s.goal_id))) return "session is a work anchor";
    return null;
  };
  const fits = (start: string, end: string, goalId: string | null, exclude?: string): string | null => {
    const a = Date.parse(start);
    const b = Date.parse(end);
    if (!(a > nowMs) || !(b > a) || b > toMs) return "outside the plan window";
    const kind = goalId ? goalKind.get(goalId) : undefined;
    if (kind && RESTRICTED.has(kind) && periods.some((p) => (p.kind === "break" || p.kind === "holiday") && a < p.e && b > p.s)) {
      return "falls in a break or holiday";
    }
    const slots = freeSlots({
      from: c.from, to: c.to, tz: c.tz, events, boundaries: c.boundaries, periods: c.periods,
      fixedSessions: [...cur.values()].filter((s) => s.status !== "skipped" && s.id !== exclude),
    });
    return slots.some((s) => Date.parse(s.start) <= a && Date.parse(s.end) >= b) ? null : "does not fit free time";
  };

  const del = db.prepare(`DELETE FROM planned_sessions ${OWNED_GUARD}`);
  const upd = db.prepare(
    `UPDATE planned_sessions SET "start" = ?, "end" = ?, status = 'moved', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') ${OWNED_GUARD}`,
  );
  const insS = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,'planned',0,'agent')`,
  );
  const insT = db.prepare(
    `INSERT INTO todos(id,user_id,session_id,goal_id,title,explainer,link_url,priority) VALUES(?,?,?,?,?,?,?,?)`,
  );

  const nowIso = now.toISOString();
  db.transaction(() => {
    const live = loadLive(db, userId, now, toMs, true);
    events = live.events;
    goalKind = new Map(live.goals.map((g) => [g.id, g.kind]));
    goalTitle = new Map(live.goals.map((g) => [g.id, g.title]));
    for (const s of live.sessions) cur.set(s.id, { ...s });
    for (const d of plan.sessions.drop) {
      const id = c.sessionRefs.get(d.session_id);
      const s = id ? cur.get(id) : undefined;
      if (!id || !s) { drop("drop", id ? "changed during run" : "unknown session ref"); continue; }
      const why = movable(s);
      if (why) { drop("drop", why); continue; }
      if (del.run(id, userId, nowIso, snapUpdated.get(id) ?? "").changes === 0) { drop("drop", "changed during run"); continue; }
      cur.delete(id);
    }
    for (const m of plan.sessions.move) {
      const id = c.sessionRefs.get(m.session_id);
      const s = id ? cur.get(id) : undefined;
      if (!id || !s) { drop("move", id ? "changed during run" : "unknown session ref"); continue; }
      const st = instant(m.start);
      const en = instant(m.end);
      if (!st || !en) { drop("move", "invalid start or end"); continue; }
      const why = movable(s) ?? fits(st, en, s.goal_id, id);
      if (why) { drop("move", why); continue; }
      if (upd.run(st, en, id, userId, nowIso, snapUpdated.get(id) ?? "").changes === 0) { drop("move", "changed during run"); continue; }
      s.start = st;
      s.end = en;
      s.status = "moved";
      moved++;
    }
    for (const a of plan.sessions.add) {
      let goalId: string | null = null;
      if (a.goal_id !== null) {
        goalId = c.goalRefs.get(a.goal_id) ?? null;
        if (!goalId) { drop("add", "unknown goal ref"); continue; }
        if (!goalKind.has(goalId)) { drop("add", "changed during run"); continue; }
      }
      const st = instant(a.start);
      const en = instant(a.end);
      if (!st || !en) { drop("add", "invalid start or end"); continue; }
      const why = fits(st, en, goalId);
      if (why) { drop("add", why); continue; }
      const id = randomUUID();
      insS.run(id, userId, goalId, a.title, st, en);
      cur.set(id, { id, goal_id: goalId, start: st, end: en, status: "planned", locked: 0, source: "agent", updated_at: "" });
      added++;
      for (const t of a.todos) {
        const ref = t.source_ref;
        const link = ref ? (ref.type === "event" ? c.eventLinks : c.emailLinks).get(ref.id) ?? null : null;
        const known = ref ? (ref.type === "event" ? c.eventLinks : c.emailLinks).has(ref.id) : false;
        const reason = known
          ? ref!.type === "event" ? "it comes from your calendar" : "it comes from your email"
          : goalId ? `it moves your "${(goalTitle.get(goalId) ?? "goal").slice(0, 80)}" goal forward` : "it is part of your plan";
        const ex = t.explainer && t.explainer.trim() ? t.explainer.trim() : explainerFor(t.title, reason);
        insT.run(randomUUID(), userId, id, goalId, t.title, ex.slice(0, 500), link, t.priority);
      }
    }
  })();
  return { added, moved, dropped };
}

export function applyDeterministic(
  db: Db,
  userId: string,
  sessions: { goal_id: string; title: string; start: string; end: string }[],
  now?: Date,
): number {
  // To-dos are for today's page only: today is `now`'s ET day, else the day of the earliest session.
  const first = sessions.map((s) => s.start).sort()[0];
  const today = etDay(now ? now.toISOString() : first ?? "");
  const ins = db.prepare(
    `INSERT INTO planned_sessions(id,user_id,goal_id,title,"start","end",status,locked,source) VALUES(?,?,?,?,?,?,'planned',0,'deterministic')`,
  );
  const insT = db.prepare(
    `INSERT INTO todos(id,user_id,session_id,goal_id,title,explainer,priority) VALUES(?,?,?,?,?,?,1)`,
  );
  db.transaction(() => {
    for (const s of sessions) {
      const id = randomUUID();
      ins.run(id, userId, s.goal_id, s.title, s.start, s.end);
      if (etDay(s.start) !== today) continue;
      insT.run(randomUUID(), userId, id, s.goal_id, s.title.slice(0, 200), explainerFor(s.title, "it is on today's plan"));
    }
  })();
  return sessions.length;
}
