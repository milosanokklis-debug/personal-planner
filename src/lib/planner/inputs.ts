import type { Db } from "@/lib/db";
import { DEFAULT_PROFILE, getProfile, getStoredProfile } from "@/lib/memory/profile";
import { listPriorities } from "@/lib/memory/priorities";
import { estimateRatios, ruleClass } from "@/lib/triage";
import { wizardScope } from "@/lib/wizard/gate";
import { scanFeeds } from "@/lib/wizard/feeds";
import { materializeWizardSeries } from "@/lib/wizard/weekly";
import { wizardRuleMap } from "@/lib/wizard/rules";
import type { Boundaries } from "./boundaries";
import { loadPeriods } from "./context";
import type { FrozenSession, PlaceInput, PlaceProject, PlaceTask, Routine, SessionCategory, TimedItem } from "./place";
import { DEFAULT_PLACEMENT_CONFIG, placementConfig, type PlacementConfig } from "./place/config";
import { localDate, zonedToUtc } from "./slots";
import { settledAnswer } from "@/lib/triage/questions";
import { effectiveClass, isClassLike } from "@/lib/triage/class-like";
import { normalizeTitle } from "@/lib/triage/store";
import { isAnchorKind } from "./weekly";
import { getWizardGoalIds } from "@/lib/profile";

export type SessionRow = {
  id: string; goal_id: string | null; title: string; start: string; end: string; status: string; locked: number;
  source: string; category: string | null; todo_id: string | null; updated_at: string; goal_kind: string | null; items?: string | null;
};
export type PlanFrame = {
  input: PlaceInput;
  /** Every non-skipped session overlapping the window (frozen and replaceable). */
  existing: SessionRow[];
  /** Planner-owned, unlocked, planned sessions starting after the freeze: the run may replace these. */
  replaceable: SessionRow[];
  todoIds: Set<string>;
};

const DAY = 86400000;
const HM = /^(\d{1,2}):(\d{2})$/;

/** "HH:MM" or "H:MM" to zero-padded "HH:MM"; null if it is not a time. */
function hm(v: string): string | null {
  const m = HM.exec(v.trim());
  return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/** preferred_times ("morning", "afternoons", "17:00-19:00") to a local window, or null. */
function prefWindow(pref: string | null): { start: string; end: string } | null {
  const p = (pref ?? "").trim().toLowerCase();
  if (p.startsWith("morning")) return { start: "06:00", end: "12:00" };
  if (p.startsWith("afternoon")) return { start: "12:00", end: "17:00" };
  if (p.startsWith("evening")) return { start: "17:00", end: "21:00" };
  const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(p);
  const a = m && hm(m[1]);
  const b = m && hm(m[2]);
  return a && b && a < b ? { start: a, end: b } : null;
}

/** Sessions per week from a goal frequency; undefined means every day. */
function perWeek(freq: string | null): number | undefined {
  const f = (freq ?? "").trim().toLowerCase();
  if (f === "daily") return undefined;
  if (f === "weekly") return 1;
  const m = /^(\d+)\s*x\s*\/\s*week$/.exec(f);
  return m ? Math.min(7, Math.max(1, Number(m[1]))) : 3;
}
const sessionsPerWeek = (freq: string | null) => perWeek(freq) ?? 7;
const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
const clampPriority = (n: number) => Math.min(3, Math.max(0, Math.round(n)));

type GoalRow = {
  id: string; kind: string; title: string; duration_min: number | null; frequency: string | null;
  preferred_times: string | null; deadline: string | null; priority: number;
};
type EventRow = { id: string; title: string | null; start: string; end: string; location: string | null; raw: string | null; cls: string | null; kept: number; kind: string; answered: number | null; calendar_id: string | null; source: string; external_id: string };

const mine = (raw: string | null): boolean => {
  try {
    const r = JSON.parse(raw ?? "{}") as { organizer?: { self?: boolean }; attendees?: { self?: boolean; responseStatus?: string }[] };
    return r.organizer?.self === true || r.attendees?.some((a) => a.self && a.responseStatus === "accepted") === true;
  } catch {
    return false;
  }
};

/** An optional event is kept when the user organises or accepted it, or it matches a goal, priority or profile entry (D2). */
function keepsOptional(e: EventRow, words: string[]): boolean {
  if (e.kept) return true;
  const t = (e.title ?? "").toLowerCase();
  return mine(e.raw) || words.some((w) => w.length >= 4 && t.includes(w));
}

const hmMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const minHm = (m: number) => { const c = Math.min(1439, Math.max(0, m)); return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`; };
/** Meals: the stored window is a preference. Default window (dont_care) gets realistic times; a stated time is window start + 1 h. */
function mealRoutine(k: "breakfast" | "lunch" | "dinner", r: { start: string; end: string; minMin: number }, wake: string): Routine {
  const base = { ref: `routine:${k}`, kind: "meal" as const, title: k[0].toUpperCase() + k.slice(1) };
  const d = DEFAULT_PROFILE.routines[k];
  if (r.start !== d.start || r.end !== d.end) return { ...base, windowStart: r.start, windowEnd: r.end, minMin: r.minMin, prefer: minHm(hmMin(r.start) + 60) };
  if (k === "breakfast") {
    const w = hmMin(wake);
    return { ...base, windowStart: minHm(w), windowEnd: minHm(w + 90), minMin: 20, targetMin: 30, prefer: minHm(w + 30) };
  }
  return k === "lunch"
    ? { ...base, windowStart: "11:30", windowEnd: "14:15", minMin: 30, targetMin: 45, prefer: "12:30" }
    : { ...base, windowStart: "17:30", windowEnd: "20:15", minMin: 30, targetMin: 45, prefer: "18:30" };
}

type FrameOptions = { now: Date; boundaries: Boundaries; windowEnd: number; frozenIds?: Set<string>; /** Local dates being replanned; sessions on other days stay frozen. */ days?: string[]; /** Imported events a conflict decision left out of planning (rows are untouched). */ hiddenEventIds?: Set<string>; placement?: Partial<PlacementConfig> };

/** Maps the database to the placement engine's input (D1, D2, D7-D9, D12). */
export function buildPlanFrame(db: Db, userId: string, o: FrameOptions): PlanFrame {
  const { now, boundaries, windowEnd } = o;
  const pc = placementConfig(o.placement);
  const tz = boundaries.tz;
  const nowMs = now.getTime();
  const windowStart = zonedToUtc(localDate(nowMs, tz), "00:00", tz);
  const startIso = new Date(windowStart).toISOString();
  const endIso = new Date(windowEnd).toISOString();
  const profile = getProfile(db, userId);
  const priorities = listPriorities(db, userId);
  const periods = loadPeriods(db, userId).map((p) => ({ ...p, start: p.start.slice(0, 10), end: p.end.slice(0, 10) }));
  // The setup wizard decides what may be planned: only the parts of steps already done (everything once completed).
  const scope = wizardScope(db, userId);
  const goals = scope.goals ? db
    .prepare(`SELECT id, kind, title, duration_min, frequency, preferred_times, deadline, priority FROM goals WHERE user_id = ? AND active = 1 ORDER BY created_at, id`)
    .all(userId) as GoalRow[] : [];

  // Routines (D7): only what the user stored (sleep, meals, shower, workout) plus workouts from gym/personal goals.
  const st = getStoredProfile(db, userId);
  const stRoutines = (st.routines ?? {}) as Record<string, unknown>;
  const hasSleep = scope.mealsSleep && Boolean(st.sleep);
  const routines: Routine[] = [];
  if (hasSleep) {
    routines.push({ ref: "routine:sleep", kind: "sleep", title: "Sleep", windowStart: boundaries.sleepStart, windowEnd: boundaries.sleepEnd, minMin: Math.round(profile.sleep.minHours * 60) });
  }
  for (const k of ["breakfast", "lunch", "dinner"] as const) {
    if (scope.mealsSleep && k in stRoutines) routines.push(mealRoutine(k, profile.routines[k], boundaries.sleepEnd));
  }
  if (scope.goals && "shower" in stRoutines) {
    const sh = profile.routines.shower;
    routines.push({ ref: "routine:shower", kind: "shower", title: "Shower", windowStart: sh.start, windowEnd: sh.end, minMin: sh.minMin });
  }

  const horizon = nowMs + pc.taskHorizonDays * DAY;
  const tasks: PlaceTask[] = [];
  const projects: PlaceProject[] = [];
  const dayCount = Math.max(1, Math.round((windowEnd - windowStart) / DAY));
  const prorate = (min: number) => (dayCount < 7 ? round5((min * dayCount) / 7) : min);
  const baseWeekly = profile.projectWeeklyMinMin;
  const ratioKind = (kind: string) => (kind === "homework" ? "school" : kind);

  // Long-term goals from the wizard (personal, weekly) are Projects; other personal frequency goals stay routines.
  const wizardIds = new Set(Object.entries(getWizardGoalIds(db, userId)).filter(([k]) => k.startsWith("goal:")).map(([, v]) => v));
  for (const g of goals) {
    const ref = `goal:${g.id}`;
    const dl = g.deadline ? Date.parse(g.deadline) : NaN;
    const daysLeft = Number.isNaN(dl) ? Infinity : (dl - nowMs) / DAY;
    const est = g.duration_min ?? 60;
    if (isAnchorKind(g.kind)) {
      // Work goals: their sessions are fixed anchors (frozen). Without fixed times a deadline makes them a task.
      const pw = prefWindow(g.preferred_times);
      if (pw) {
        // Preferred times make it recurring work blocks the engine places itself.
        routines.push({ ref: `work:${g.id}`, kind: "work", title: g.title, windowStart: pw.start, windowEnd: pw.end, minMin: est, targetMin: est, perWeek: perWeek(g.frequency) });
      } else if (g.deadline && daysLeft > 0 && dl <= horizon) {
        tasks.push({ ref, title: g.title, deadline: g.deadline, estimateMin: est, priority: clampPriority(g.priority), area: "job", kind: "job" });
      }
    } else if (g.kind === "personal" && wizardIds.has(g.id) && g.frequency?.trim().toLowerCase() === "weekly") {
      const weekly = g.duration_min ? g.duration_min * sessionsPerWeek(g.frequency) : baseWeekly ?? pc.weeklyMin;
      projects.push({ ref, title: g.title, deadline: g.deadline && !Number.isNaN(dl) && daysLeft > 0 ? g.deadline : undefined, weeklyMinMin: prorate(weekly) });
    } else if (g.kind === "gym" || (g.frequency && ["personal", "necessity", "other"].includes(g.kind))) {
      const w = prefWindow(g.preferred_times) ?? { start: "06:00", end: "21:00" };
      const min = g.duration_min ?? profile.routines.workout.minMin;
      routines.push({ ref, kind: g.kind === "gym" ? "workout" : "personal", title: g.title, windowStart: w.start, windowEnd: w.end, minMin: min, targetMin: min, perWeek: perWeek(g.frequency) });
    } else if (g.deadline && daysLeft > 0 && daysLeft <= 14) {
      if (dl <= horizon) tasks.push({ ref, title: g.title, deadline: g.deadline, estimateMin: est, priority: clampPriority(g.priority), area: g.kind === "homework" ? "school" : undefined, kind: ratioKind(g.kind) });
    } else if (g.deadline || g.frequency || g.kind === "homework") {
      let weekly = g.duration_min && g.frequency ? g.duration_min * sessionsPerWeek(g.frequency) : baseWeekly ?? pc.weeklyMin;
      if (g.duration_min && !g.frequency) weekly = Math.min(weekly, g.duration_min); // never more per week than the remaining estimate
      projects.push({ ref, title: g.title, deadline: g.deadline && !Number.isNaN(dl) ? g.deadline : undefined, weeklyMinMin: prorate(weekly), area: g.kind === "homework" ? "school" : undefined });
    }
  }

  if (scope.goals && "workout" in stRoutines && !goals.some((g) => g.kind === "gym")) {
    const wo = profile.routines.workout;
    routines.push({ ref: "routine:workout", kind: "workout", title: "Workout", windowStart: wo.start, windowEnd: wo.end, minMin: wo.minMin, targetMin: wo.minMin, perWeek: wo.perWeek ?? 3 });
  }

  // Open task to-dos (email, Canvas, manual with a due date) and maintenance to-dos (low priority, no deadline).
  if (scope.tasks) try { scanFeeds(db, userId); } catch { /* feed scan must not block planning */ } // tags to-dos the extractor just created
  const todos = !scope.tasks ? [] : db
    .prepare(
      `SELECT id, title, source, COALESCE(due_at, due) AS due_at, estimate_min, area, block_kind, priority FROM todos
       WHERE user_id = ? AND done_at IS NULL AND (estimate_min IS NULL OR estimate_min > 0)
         AND NOT EXISTS (SELECT 1 FROM todos c WHERE c.user_id = todos.user_id AND c.carried_from = todos.id)
       ORDER BY created_at, id`,
    )
    .all(userId) as { id: string; title: string; source: string; due_at: string | null; estimate_min: number | null; area: string | null; block_kind: string | null; priority: number | null }[];
  const todoIds = new Set<string>();
  const lastDay = localDate(windowEnd - 1, tz);
  for (const t of todos) {
    const maintenance = t.source === "maintenance";
    // No due date: low priority, anywhere in the window. Past due: as soon as possible (due dates never drop a task).
    let deadline = t.due_at ?? lastDay;
    let priority = maintenance ? 0 : t.due_at ? t.priority ?? 1 : Math.min(t.priority ?? 0, 1);
    if (maintenance) deadline = lastDay;
    const dl = Date.parse(deadline);
    if (Number.isNaN(dl) || (!maintenance && dl > horizon)) continue;
    if (!maintenance && dl <= nowMs) {
      deadline = lastDay;
      priority = Math.max(priority, 2);
    }
    tasks.push({
      ref: t.id, title: t.title, deadline, estimateMin: t.estimate_min ?? pc.defaultEstimateMin, priority,
      area: t.area ?? undefined, kind: t.block_kind ?? t.area ?? undefined, ...(maintenance ? { maintenance: true } : {}),
    });
    todoIds.add(t.id);
  }

  materializeWizardSeries(db, userId, now, { fromMs: windowStart, toMs: windowEnd });
  // Calendar events by triage class (D2): essential (incl. ask and class-like) -> fixed, kept optional and untriaged (tentative) -> soft.
  const events = db
    .prepare(
      `SELECT e.id, e.title, e."start", e."end", e.location, e.raw, e.kind, e.calendar_id, e.source, e.external_id, t.answered,
         CASE WHEN e.source = 'wizard' THEN 'essential' ELSE t.class END AS cls, t.kept FROM events e
       LEFT JOIN calendars c ON c.id = e.calendar_id AND c.user_id = e.user_id
       LEFT JOIN event_triage t ON t.user_id = e.user_id AND t.event_id = e.id
       WHERE e.user_id = ? AND (c.id IS NULL OR c.included = 1) AND e.all_day = 0 AND e.kind != 'assignment' AND (? OR NOT (e.source = 'wizard' AND e.kind = 'obligation')) AND e."end" > ? AND e."start" < ? ORDER BY e."start", e.id`,
    )
    .all(userId, scope.obligations ? 1 : 0, startIso, endIso) as EventRow[];
  const picks = wizardRuleMap(db, userId, events);
  const rules = ruleClass(db, userId, events);
  const words = [...priorities.flatMap((p) => [p.name, p.area]), ...goals.map((g) => g.title)].map((w) => w.toLowerCase());
  const keepStmt = db.prepare("UPDATE event_triage SET kept = 1 WHERE user_id = ? AND event_id = ? AND kept = 0");
  const fixed: TimedItem[] = [];
  const soft: TimedItem[] = [];
  const seenClass = new Set<string>();
  for (const ev of events) {
    let cls = effectiveClass(ev);
    if (cls === "hidden") continue;
    // Explicit choices first: overflow skip, an answered triage row, the wizard pick, a triage rule; then class-like, then the classifier.
    if (settledAnswer(db, userId, "overflow", "event", ev.id) === "skip") continue;
    if (ev.source !== "wizard") {
      if (ev.answered && ev.cls) cls = ev.cls;
      else if (picks.has(ev.id)) cls = picks.get(ev.id) ? "essential" : "optional";
      else if (rules.has(ev.id)) cls = rules.get(ev.id)!;
    }
    const e = { ...ev, cls };
    let seenKey = "";
    if (isClassLike(e)) {
      const key = `${normalizeTitle(e.title ?? "")}|${e.start}|${e.end}`;
      if (seenClass.has(key)) continue; // same class on several calendars is one block
      seenKey = key;
    }
    if (o.hiddenEventIds?.has(e.id)) continue;
    if (seenKey) seenClass.add(seenKey);
    const item: TimedItem = { ref: e.id, title: e.title ?? "Event", start: e.start, end: e.end, ...(e.location ? { location: e.location } : {}) };
    if (e.cls === "essential") fixed.push(item);
    else if (e.cls == null) soft.push(item); // untriaged = tentative, never planned over
    else if (e.cls === "optional" && keepsOptional(e, words)) {
      keepStmt.run(userId, e.id);
      soft.push(item);
    }
  }

  const existing = (db
    .prepare(
      `SELECT s.id, s.goal_id, s.title, s."start", s."end", s.status, s.locked, s.source, s.category, s.todo_id, s.items, s.updated_at, g.kind AS goal_kind
       FROM planned_sessions s LEFT JOIN goals g ON g.id = s.goal_id AND g.user_id = s.user_id
       WHERE s.user_id = ? AND s.status != 'skipped' AND s."end" > ? AND s."start" < ? ORDER BY s."start", s.id`,
    )
    .all(userId, startIso, endIso) as SessionRow[]);
  // Tombstones (skipped + locked) are busy obstacles for their slot, never credit and never replaced.
  const tombstones = db
    .prepare(`SELECT id, title, "start", "end" FROM planned_sessions WHERE user_id = ? AND status = 'skipped' AND locked = 1 AND "end" > ? AND "start" < ? ORDER BY "start", id`)
    .all(userId, startIso, endIso) as { id: string; title: string; start: string; end: string }[];
  const freezeUntil = nowMs + pc.freezeMs;
  const replaceable = existing.filter(
    (s) =>
      (s.source === "deterministic" || s.source === "agent") && !s.locked && s.status === "planned" &&
      Date.parse(s.start) > freezeUntil && !isAnchorKind(s.goal_kind) && !o.frozenIds?.has(s.id) &&
      (!o.days || o.days.includes(localDate(Date.parse(s.start), tz))),
  );
  const open = new Set(replaceable.map((s) => s.id));
  const routineByTitle = new Map(routines.map((r) => [r.title, r.ref]));
  const timed = [...fixed, ...soft];
  const frozen: FrozenSession[] = existing.filter((s) => !open.has(s.id)).map((s) => {
    const category = (s.category ?? "fixed") as SessionCategory;
    const same = timed.find((t) => t.title === s.title && Date.parse(t.start) === Date.parse(s.start) && Date.parse(t.end) === Date.parse(s.end));
    const goal = s.goal_id ? `goal:${s.goal_id}` : `session:${s.id}`;
    const ref =
      category === "task" ? s.todo_id ?? goal
      : category === "project" ? goal
      : category === "routine" ? routineByTitle.get(s.title) ?? goal
      : same?.ref ?? `session:${s.id}`;
    let credits: { ref: string; minutes: number }[] | undefined;
    if (category === "task" && s.items) {
      try {
        const parsed = (JSON.parse(s.items) as { ref?: string; minutes?: number }[]).filter((i) => i.ref && Number.isFinite(i.minutes));
        const durMin = Math.max(0, (Date.parse(s.end) - Date.parse(s.start)) / 60000);
        if (parsed.length) credits = parsed.map((i) => ({ ref: i.ref as string, minutes: Math.min(Math.max(i.minutes as number, 0), durMin) }));
      } catch {
        credits = undefined;
      }
    }
    return { category, title: s.title, start: s.start, end: s.end, ref, ...(s.goal_id && isAnchorKind(s.goal_kind) ? { goalId: s.goal_id } : {}), ...(credits ? { credits } : {}), ...(same?.location ? { location: same.location } : {}) };
  });

  for (const t of tombstones) frozen.push({ category: "fixed", title: t.title, start: t.start, end: t.end, ref: `session:${t.id}` });

  // Job shifts (already widened by the commute at onboarding) are fixed, so nothing else lands in them.
  const jobRows = db.prepare(`SELECT id, title, constraints FROM goals WHERE user_id = ? AND active = 1 AND kind = 'job' AND constraints IS NOT NULL`).all(userId) as { id: string; title: string; constraints: string }[];
  const sameTitleOverlap = (title: string, s: number, e: number) =>
    [...fixed, ...frozen].some((x) => x.title === title && Date.parse(x.start) < e && Date.parse(x.end) > s);
  for (const jr of scope.obligations ? jobRows : []) {
    if (routines.some((r) => r.ref === `work:${jr.id}`)) continue;
    let cs: { type?: string; days?: number[]; from?: string; to?: string }[] = [];
    try { cs = JSON.parse(jr.constraints); } catch { continue; }
    for (let t = windowStart - DAY; t < windowEnd; t += DAY) {
      const date = localDate(t + 12 * 3600000, tz);
      const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
      for (const c of Array.isArray(cs) ? cs : []) {
        if (c?.type !== "shift" || !c.from || !c.to || !c.days?.includes(dow)) continue;
        const s = zonedToUtc(date, c.from, tz);
        let e = zonedToUtc(date, c.to, tz);
        if (e <= s) e = zonedToUtc(localDate(t + 36 * 3600000, tz), c.to, tz); // night shift ends next day
        e = Math.min(e, windowEnd);
        if (e > s && e > windowStart && s < windowEnd && !sameTitleOverlap(jr.title, s, e)) fixed.push({ ref: `shift:${jr.id}:${date}`, title: jr.title, start: new Date(s).toISOString(), end: new Date(e).toISOString() });
      }
    }
  }

  const priorityRank: Record<string, number> = {};
  for (const p of priorities) priorityRank[p.area] ??= p.rank;

  // Task blocks from the wizard's tasks step: the only places task work may go.
  const taskBlocks = (!scope.tasks ? [] : db.prepare("SELECT kind, days, start_min, end_min, max_block_min FROM task_blocks WHERE user_id = ? ORDER BY rowid").all(userId) as { kind: string; days: string; start_min: number; end_min: number; max_block_min: number }[])
    .map((b) => ({ kind: b.kind, days: JSON.parse(b.days) as number[], startMin: b.start_min, endMin: b.end_min, maxBlockMin: b.max_block_min }));
  const floor = o.placement?.floorMin !== undefined && o.placement.floorMin !== DEFAULT_PLACEMENT_CONFIG.floorMin ? o.placement.floorMin : profile.freeFloorMin;
  const input: PlaceInput = {
    window: { start: startIso, end: endIso }, tz, now: now.toISOString(), frozen, fixed, soft, routines, tasks, projects,
    periods, profile: { bestHours: profile.bestHours, freeFloorMin: floor }, priorityRank, taskBlocks, freeGoalMin: floor * 7,
    estimateRatios: estimateRatios(db, userId), bufferMin: boundaries.bufferMin, config: pc,
    ...(hasSleep ? {} : { night: { start: boundaries.sleepStart, end: boundaries.sleepEnd } }),
  };
  return { input, existing, replaceable, todoIds };
}
