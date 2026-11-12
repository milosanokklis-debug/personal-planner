import type { Period, Slot } from "./slots";

export type PlanGoal = {
  id: string;
  kind: string;
  title: string;
  duration_min: number;
  frequency?: string | null;
  preferred_times?: string | null;
  deadline?: string | null;
  priority?: number;
};
export type PlanInput = {
  goals: PlanGoal[];
  slots: Slot[];
  existingSessions: { goal_id?: string | null; start: string; end: string }[];
  periods: Period[];
  now: string;
  tz: string;
};
export type PlanResult = {
  sessions: { goal_id: string; title: string; start: string; end: string }[];
  unplaced: { goal_id: string; reason: string }[];
};

/** STUB (red phase). */
export function planDeterministic(_input: PlanInput): PlanResult {
  return { sessions: [], unplaced: [] };
}
