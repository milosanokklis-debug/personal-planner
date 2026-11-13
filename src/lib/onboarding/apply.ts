import type { Db } from "@/lib/db";
import { createGoal, updateGoal } from "@/lib/goals";
import { validateGoalInput, type GoalInput } from "@/lib/goals/schema";
import { getOnboardingState, getUserProfile, getWizardGoalIds, saveAnswer, setWizardGoalIds } from "@/lib/profile";
import type { UserProfile } from "@/lib/profile/types";
import { estimateGoals, fallbackEstimate, isUserEstimate, type Estimate, type GoalAnswer } from "./estimate";

export type ApplyOnboardingResult = {
  profile: UserProfile;
  goalIds: Record<string, string>;
  estimates: Record<string, unknown>;
};

/** Sessions per week and minutes per session so the sessions before the deadline cover the estimate. */
function schedule(e: Estimate, deadline?: string): { frequency: string; duration: number } {
  const days = deadline ? Math.floor((Date.parse(`${deadline}T00:00:00Z`) - Date.now()) / 864e5) : 14;
  const weeks = Math.max(1, Math.floor(days / 7));
  const need = e.estimateHours * 60;
  const perWeek = Math.min(14, Math.max(1, e.sessionsPerWeek, Math.ceil(need / (weeks * e.sessionMinutes))));
  const duration = Math.min(720, Math.max(5, e.sessionMinutes, Math.ceil(need / (weeks * perWeek))));
  return { frequency: `${perWeek}x/week`, duration };
}

const isName = (n: unknown): n is string => typeof n === "string" && n.trim() !== "";
const isDate = (d: unknown): d is string => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d);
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
  const estimates = await estimateGoals(validGoals(before.goals), { calendars: before.calendars });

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

  // a user-supplied estimate keeps its hours; session shape comes from the fallback
  const sched: Record<string, Estimate> = {};
  for (const g of validGoals(profile.goals)) {
    const fb = fallbackEstimate(g);
    sched[g.title] = estimates[g.title] ?? { ...fb, estimateHours: g.estimateHours ?? fb.estimateHours };
  }
  const goalIds = syncGoals(db, userId, goalInputs(profile, sched));

  return { profile, goalIds, estimates };
}
