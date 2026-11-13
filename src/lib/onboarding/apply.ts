import type { Db } from "@/lib/db";
import { createGoal, updateGoal } from "@/lib/goals";
import { validateGoalInput, type GoalInput } from "@/lib/goals/schema";
import { DEFAULT_PROFILE, setProfile } from "@/lib/memory/profile";
import { getOnboardingState, getUserProfile, getWizardGoalIds, saveAnswer, setWizardGoalIds } from "@/lib/profile";
import type { MealAnswer, UserProfile } from "@/lib/profile/types";
import { DAYS } from "./questions";
import { estimateGoals, fallbackEstimate, isUserEstimate, type Estimate, type GoalAnswer } from "./estimate";

export type ApplyOnboardingResult = {
  profile: UserProfile;
  goalIds: Record<string, string>;
  estimates: Record<string, unknown>;
};

const dayNums = (days: string[]) => days.map((d) => DAYS.indexOf(d)).filter((n) => n >= 0);
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const toTime = (m: number) => {
  const c = Math.max(0, Math.min(1439, m));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
};
/** Flexible window from an hour before the stated time to an hour after its end. */
const around = (time: string, minutes: number) => ({
  start: toTime(toMin(time) - 60),
  end: toTime(toMin(time) + minutes + 60),
  minMin: minutes,
});

function profilePatch(p: UserProfile): Record<string, unknown> {
  const routines: Record<string, unknown> = {};
  const meal = (key: "breakfast" | "lunch" | "dinner", a?: MealAnswer) => {
    if (a === "dont_care") routines[key] = { ...DEFAULT_PROFILE.routines[key] };
    else if (a && typeof a === "object" && typeof a.time === "string" && typeof a.minutes === "number") routines[key] = around(a.time, a.minutes);
  };
  meal("breakfast", p.meals?.breakfast);
  meal("lunch", p.meals?.lunch);
  meal("dinner", p.meals?.dinner);
  if (p.shower?.minutes) routines.shower = { start: "06:00", end: "22:00", minMin: p.shower.minutes };
  else if (p.shower) routines.shower = { ...DEFAULT_PROFILE.routines.shower };
  const ex = p.exercise;
  if (ex?.minutes) {
    const perWeek =
      ex.unit === "day" ? (ex.perDay ? Math.min(14, ex.perDay * 7) : undefined)
      : ex.unit === "week" ? ex.perWeek ?? undefined
      : (ex.perWeek ?? (ex.perDay ? Math.min(14, ex.perDay * 7) : undefined));
    routines.workout = { start: "06:00", end: "21:00", minMin: ex.minutes, ...(perWeek ? { perWeek } : {}) };
  } else if (ex) routines.workout = { ...DEFAULT_PROFILE.routines.workout };
  const patch: Record<string, unknown> = {};
  if (Object.keys(routines).length) patch.routines = routines;
  if (p.sleep?.bed && p.sleep.wake) patch.sleep = { start: p.sleep.bed, end: p.sleep.wake };
  return patch;
}

/** Sessions per week and minutes per session so the sessions before the deadline cover the estimate. */
function schedule(e: Estimate, deadline?: string): { frequency: string; duration: number } {
  const days = deadline ? Math.floor((Date.parse(`${deadline}T00:00:00Z`) - Date.now()) / 864e5) : 14;
  const weeks = Math.max(1, Math.floor(days / 7));
  const need = e.estimateHours * 60;
  const perWeek = Math.min(14, Math.max(1, e.sessionsPerWeek, Math.ceil(need / (weeks * e.sessionMinutes))));
  const duration = Math.min(720, Math.max(5, e.sessionMinutes, Math.ceil(need / (weeks * perWeek))));
  return { frequency: `${perWeek}x/week`, duration };
}

const isTime = (t: unknown): t is string => typeof t === "string" && /^\d\d:\d\d$/.test(t);
const isDays = (d: unknown): d is string[] => Array.isArray(d) && d.length > 0 && d.every((x) => typeof x === "string");
const isName = (n: unknown): n is string => typeof n === "string" && n.trim() !== "";
const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d);
const num = (n: unknown, d: number) => (typeof n === "number" && n > 0 ? n : d);
const list = <T,>(x: unknown): T[] => (Array.isArray(x) ? (x.filter((i) => i && typeof i === "object") as T[]) : []);

/** The wizard's list editor stores plain `{name}` rows: read them as recurring goals titled by that name. */
const validGoals = (x: unknown): GoalAnswer[] =>
  list<GoalAnswer & { name?: unknown }>(x)
    .map((g) => {
      const title = isName(g.title) ? g.title : isName(g.name) ? g.name.trim() : g.title;
      const deadline = isDate(g.deadline) ? g.deadline : undefined;
      return { ...g, title, deadline, kind: g.kind === "long_term" || !deadline ? ("long_term" as const) : ("one_off" as const) };
    })
    .filter((g) => isName(g.title));

function goalInputs(p: UserProfile, est: Record<string, Estimate>): Record<string, Partial<GoalInput>> {
  const out: Record<string, Partial<GoalInput>> = {};
  // only answer branches the wizard would still ask: stale subtrees are ignored
  const raw = p as Record<string, unknown>;
  const jobs: UserProfile["jobs"] = [];
  if (raw.has_job === true || (raw.has_job === undefined && Array.isArray(raw.jobs))) {
    const all = Array.isArray(raw.jobs) ? raw.jobs : [];
    for (const j of all) {
      jobs.push(j as never);
      if (!j || (j as { another?: unknown }).another !== true) break;
    }
  }
  const classes = p.school?.enrolled === true || p.school?.enrolled === undefined ? p.school?.classes : [];
  list<NonNullable<UserProfile["jobs"]>[number]>(jobs).forEach((j, i) => {
    if (!isName(j.name) || !isDays(j.days) || !isTime(j.start) || !isTime(j.end)) return;
    const days = dayNums(j.days);
    const commute = j.mode === "remote" ? 0 : (j.commuteMin ?? 0);
    const widen = (ds: number[], m: number) => ({ type: "shift" as const, days: ds, from: toTime(toMin(j.start) - m), to: toTime(toMin(j.end) + m) });
    const inPerson = j.mode === "hybrid" && j.inPersonDays ? dayNums(j.inPersonDays) : days;
    const far = days.filter((d) => inPerson.includes(d));
    const near = days.filter((d) => !inPerson.includes(d));
    // same gate as engine.ts: shifts only for in_person/hybrid, or remote with fixed hours; null mode has none
    const hasShift = j.mode === "in_person" || j.mode === "hybrid" || (j.mode === "remote" && j.schedule === "rigid");
    const constraints = [];
    if (hasShift && far.length) constraints.push(widen(far, commute));
    if (hasShift && near.length) constraints.push(widen(near, 0));
    const async = j.mode === "remote" && j.schedule === "async";
    out[`job:${i}`] = {
      kind: "job",
      title: j.name,
      notes: async ? `Flexible hours, about ${(toMin(j.end) - toMin(j.start)) / 60} h on ${j.days.join(", ")}.` : commute ? `Shift widened by a ${commute} min commute each way.` : null,
      constraints: async ? [] : constraints,
    };
  });
  list<NonNullable<NonNullable<UserProfile["school"]>["classes"]>[number]>(classes).forEach((c, i) => {
    // fields explicitly skipped (null) mean no class goal (AC-E1); absent fields mean "times not set" (AC-I3)
    if (!isName(c.name) || c.days === null || c.start === null || c.end === null) return;
    out[`class:${i}:${c.name}`] = {
      kind: "other",
      title: `Class: ${c.name}`,
      ...(isDays(c.days) && isTime(c.start) && isTime(c.end) ? { constraints: [{ type: "shift" as const, days: dayNums(c.days), from: c.start, to: c.end }] } : { constraints: [], notes: "times not set" }),
    };
  });
  for (const h of list<NonNullable<UserProfile["hobbies"]>[number]>(p.hobbies)) {
    if (!isName(h.name)) continue;
    out[`hobby:${h.name}`] = { kind: "personal", title: h.name, frequency: `${num(h.perWeek, 2)}x/week`, duration_min: num(h.minutes, 60) };
  }
  for (const o of list<NonNullable<UserProfile["obligations"]>[number]>(p.obligations))
    if (isName(o.name)) out[`obligation:${o.name}`] = { kind: "work", title: o.name, frequency: `${num(o.perWeek, 1)}x/week`, duration_min: num(o.minutes, 120) };
  for (const g of validGoals(p.goals)) {
    const e = est[g.title] ?? fallbackEstimate(g);
    if (g.kind === "long_term") {
      const fromHours = g.estimatedBy === "user" && typeof g.estimateHours === "number" && g.estimateHours > 0;
      if (fromHours) {
        out[`goal:${g.title}`] = { kind: "personal", title: g.title, frequency: "weekly", duration_min: Math.max(60, Math.min(120, Math.round(g.estimateHours! * 60))) };
        continue;
      }
      const perWeek = Math.max(1, Math.min(14, e.sessionsPerWeek));
      out[`goal:${g.title}`] = { kind: "personal", title: g.title, frequency: perWeek === 1 ? "weekly" : `${perWeek}x/week`, duration_min: e.sessionMinutes };
    } else {
      const s = schedule(e, g.deadline);
      out[`goal:${g.title}`] = { kind: "homework", title: g.title, deadline: g.deadline ?? null, frequency: s.frequency, duration_min: s.duration, notes: e.rationale || null };
    }
  }
  return out;
}

/** Creates or updates the wizard's goals, deactivating those no longer in the answers. Never touches other goals. */
function syncGoals(db: Db, userId: string, inputs: Record<string, Partial<GoalInput>>): Record<string, string> {
  const ids = getWizardGoalIds(db, userId);
  const next: Record<string, string> = {};
  for (const [key, input] of Object.entries(inputs)) {
    const v = validateGoalInput({ ...input, active: 1 });
    if (!v.ok) {
      if (ids[key]) next[key] = ids[key]; // invalid now, but still wanted: stay active
      continue;
    }
    const rest: Record<string, unknown> = { ...v.value };
    delete rest.active;
    next[key] = ids[key] && updateGoal(db, userId, ids[key], rest) ? ids[key] : createGoal(db, userId, v.value).id;
  }
  for (const [key, id] of Object.entries(ids)) if (!(key in next)) updateGoal(db, userId, id, { active: 0 });
  setWizardGoalIds(db, userId, next);
  return next;
}

/** Writes the saved onboarding answers into the planner profile, goals and calendars. Idempotent. */
export async function applyOnboarding(db: Db, userId: string): Promise<ApplyOnboardingResult> {
  const before = getUserProfile(db, userId) ?? { version: 1 as const };
  const estimates = await estimateGoals(validGoals(before.goals), before);

  if (validGoals(before.goals).length) {
    const step = getOnboardingState(db, userId).currentStep ?? "apply";
    const goals: GoalAnswer[] = validGoals(before.goals).map((g) => {
      const e = estimates[g.title];
      if (e) return { ...g, estimateHours: e.estimateHours, estimatedBy: e.estimatedBy };
      return isUserEstimate(g) ? { ...g, estimatedBy: "user" as const } : g;
    });
    saveAnswer(db, userId, "goals", goals, step);
  }
  const profile = getUserProfile(db, userId) ?? before;

  const patch = profilePatch(profile);
  if (Object.keys(patch).length) setProfile(db, userId, patch);

  // a user-supplied estimate keeps its hours; session shape comes from the fallback
  const sched: Record<string, Estimate> = {};
  for (const g of validGoals(profile.goals)) {
    const fb = fallbackEstimate(g);
    sched[g.title] = estimates[g.title] ?? { ...fb, estimateHours: g.estimateHours ?? fb.estimateHours };
  }
  const goalIds = syncGoals(db, userId, goalInputs(profile, sched));

  for (const c of profile.calendars ?? [])
    if (c.purpose === "ignore") db.prepare("UPDATE calendars SET included=0, sync_token=NULL WHERE id=? AND user_id=?").run(c.calendarId, userId);

  return { profile, goalIds, estimates };
}
