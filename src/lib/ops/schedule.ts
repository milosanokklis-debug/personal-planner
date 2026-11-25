import type { JobState, Lane } from "@ops-hub/client";
import { addDays, localDate, subtract, weekday, zonedToUtc, type Interval } from "@/lib/planner/slots";
import type { DayKey, ScheduleGoals } from "./goals-shape";

/**
 * "Plan my week": a deterministic, model-free placer. Earliest deadline first, chunks of at most 90 minutes, only in
 * free time inside working hours, never in protected times or busy time, never past a task's due time, and at most the
 * daily ceiling of scheduled work per local day. Active work-lane jobs get one block each after the tasks.
 * It is separate from the planner's place() (src/lib/planner/place), which places goals, routines and task_blocks
 * windows for plan runs; this one only follows the three ops-web goals and must not change plan runs.
 */
export type PlanTask = { id: string; title: string; due_at: string | null; estimate_min: number | null };
export type PlanJob = { id: string; title: string; lane: Lane; state: JobState };
export type Span = { start: string; end: string };
export type PlanInput = {
  now: Date;
  days: number;
  tz: string;
  goals: ScheduleGoals;
  tasks: PlanTask[];
  jobs: PlanJob[];
  /** Other calendars' events and the planner's own sessions. */
  busy: Span[];
  /** The scheduler's earlier blocks that stay (already started): busy, and they count toward the ceiling. */
  kept: Span[];
};
export type PlannedBlock = { kind: "task" | "job"; ref_id: string; title: string; start: string; end: string };
export type Unplaced = { kind: "task" | "job"; ref_id: string; title: string; minutes: number };
export type PlanResult = { blocks: PlannedBlock[]; unplaced: Unplaced[] };

export const MAX_CHUNK_MIN = 90;
const MIN_CHUNK_MIN = 15;
const MIN_JOB_MIN = 30;
const BREAK_MIN = 15;
const MIN = 60_000;
const STEP = 5 * MIN;
const ACTIVE_JOB: JobState[] = ["ready", "claimed", "questions", "running"];
const BY_WEEKDAY: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

type Slot = { date: string; s: number; e: number };

const ms = (iso: string) => Date.parse(iso);

export function planWeek(i: PlanInput): PlanResult {
  const from = Math.ceil(i.now.getTime() / STEP) * STEP;
  const to = from + i.days * 86_400_000;
  const tz = i.tz;
  const blocked: Interval[] = [...i.busy, ...i.kept].map((b) => [ms(b.start), ms(b.end)] as Interval).filter(([s, e]) => e > s);

  // Free time per local day, and the minutes of the daily ceiling still open on it.
  const slots: Slot[] = [];
  const left = new Map<string, number>();
  const ceiling = Math.floor(i.goals.dailyCeilingHours * 60);
  for (let date = localDate(from, tz), last = localDate(to - 1, tz); date <= last; date = addDays(date, 1)) {
    const key = BY_WEEKDAY[weekday(date)];
    const w = i.goals.workingHours[key];
    if (!w) continue;
    const base: Interval = [Math.max(from, zonedToUtc(date, w.start, tz)), Math.min(to, zonedToUtc(date, w.end, tz))];
    if (base[1] <= base[0]) continue;
    const prot = i.goals.protected
      .filter((p) => p.days.includes(key))
      .map((p) => [zonedToUtc(date, p.start, tz), zonedToUtc(date, p.end, tz)] as Interval);
    for (const [s, e] of subtract([base], [...prot, ...blocked]).sort((a, b) => a[0] - b[0])) {
      // Start on a 5-minute mark so blocks line up after odd-ended busy events.
      const s5 = Math.ceil(s / STEP) * STEP;
      if (e - s5 >= MIN_CHUNK_MIN * MIN) slots.push({ date, s: s5, e });
    }
    const keptMin = i.kept.filter((k) => localDate(ms(k.start), tz) === date).reduce((t, k) => t + (ms(k.end) - ms(k.start)) / MIN, 0);
    left.set(date, Math.max(0, ceiling - keptMin));
  }
  slots.sort((a, b) => a.s - b.s);

  const blocks: PlannedBlock[] = [];
  /** First slot (in time order) that fits a block of at least `least` minutes, up to `most`, ending by `limit`. */
  const take = (most: number, least: number, limit: number): Interval | null => {
    for (const slot of slots) {
      if (slot.s >= limit) break;
      const day = left.get(slot.date) ?? 0;
      const avail = Math.floor((Math.min(slot.e, limit) - slot.s) / MIN);
      const len = Math.min(most, avail, day);
      if (len < least || len <= 0) continue;
      const b: Interval = [slot.s, slot.s + len * MIN];
      slot.s = b[1] + BREAK_MIN * MIN;
      left.set(slot.date, day - len);
      return b;
    }
    return null;
  };

  const unplaced: Unplaced[] = [];
  const tasks = i.tasks
    .filter((t) => t.due_at && !Number.isNaN(ms(t.due_at)) && t.estimate_min && t.estimate_min > 0)
    .sort((a, b) => ms(a.due_at!) - ms(b.due_at!) || a.id.localeCompare(b.id));
  for (const t of tasks) {
    let rest = Math.round(t.estimate_min!);
    const due = ms(t.due_at!);
    while (rest > 0) {
      const b = take(Math.min(MAX_CHUNK_MIN, rest), Math.min(MIN_CHUNK_MIN, rest), due);
      if (!b) break;
      blocks.push({ kind: "task", ref_id: t.id, title: t.title, start: new Date(b[0]).toISOString(), end: new Date(b[1]).toISOString() });
      rest -= (b[1] - b[0]) / MIN;
    }
    if (rest > 0) unplaced.push({ kind: "task", ref_id: t.id, title: t.title, minutes: rest });
  }

  for (const j of i.jobs.filter((x) => x.lane === "work" && ACTIVE_JOB.includes(x.state))) {
    const b = take(MAX_CHUNK_MIN, MIN_JOB_MIN, to);
    if (b) blocks.push({ kind: "job", ref_id: j.id, title: j.title, start: new Date(b[0]).toISOString(), end: new Date(b[1]).toISOString() });
    else unplaced.push({ kind: "job", ref_id: j.id, title: j.title, minutes: MAX_CHUNK_MIN });
  }

  blocks.sort((a, b) => ms(a.start) - ms(b.start));
  return { blocks, unplaced };
}
