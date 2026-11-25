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
/** course: the task's course (hub meta.course, set by the Canvas feed), for the course-hours goals. */
export type PlanTask = { id: string; title: string; due_at: string | null; estimate_min: number | null; course?: string | null };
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
  /** Optional end of the window (ms), before now + days: a replan first looks only at the rest of today. */
  until?: number;
  /** Optional shortest task chunk (default 15): a moved block keeps its length in one piece. */
  minChunkMin?: number;
};
/** kind course: a study block for a course-hours goal; ref_id is "course:<name>". */
export type BlockKind = "task" | "job" | "course";
export type PlannedBlock = { kind: BlockKind; ref_id: string; title: string; start: string; end: string };
export type Unplaced = { kind: BlockKind; ref_id: string; title: string; minutes: number };
/** One course-hours goal: met, or how far it got and why it stopped. */
export type GoalReport = { course: string; targetMin: number; placedMin: number; met: boolean; reason?: string };
export type PlanResult = { blocks: PlannedBlock[]; unplaced: Unplaced[]; goals: GoalReport[] };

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
  const to = Math.min(from + i.days * 86_400_000, i.until ?? Infinity);
  const tz = i.tz;
  const sl = i.goals.sleep;
  /** Sleep intervals touching a local date: last night's tail and tonight's start (or one span when it does not cross midnight). */
  const sleepOn = (date: string): Interval[] => {
    if (!sl) return [];
    if (sl.start < sl.end) return [[zonedToUtc(date, sl.start, tz), zonedToUtc(date, sl.end, tz)]];
    return [
      [zonedToUtc(addDays(date, -1), sl.start, tz), zonedToUtc(date, sl.end, tz)],
      [zonedToUtc(date, sl.start, tz), zonedToUtc(addDays(date, 1), sl.end, tz)],
    ];
  };
  const blocked: Interval[] = [...i.busy, ...i.kept].map((b) => [ms(b.start), ms(b.end)] as Interval).filter(([s, e]) => e > s);

  // Free time per local day, and the minutes of the daily ceiling still open on it.
  const slots: Slot[] = [];
  const left = new Map<string, number>();
  const ceiling = Math.floor(i.goals.dailyCeilingHours * 60);
  for (let date = localDate(from, tz), last = localDate(to - 1, tz); date <= last; date = addDays(date, 1)) {
    const key = BY_WEEKDAY[weekday(date)];
    const w = i.goals.workingHours[key];
    if (!w) continue;
    const latest = i.goals.latestBlockTime && i.goals.latestBlockTime < w.end ? i.goals.latestBlockTime : w.end;
    const base: Interval = [Math.max(from, zonedToUtc(date, w.start, tz)), Math.min(to, zonedToUtc(date, latest, tz))];
    if (base[1] <= base[0]) continue;
    const prot = i.goals.protected
      .filter((p) => p.days.includes(key))
      .map((p) => [zonedToUtc(date, p.start, tz), zonedToUtc(date, p.end, tz)] as Interval);
    for (const [s, e] of subtract([base], [...prot, ...sleepOn(date), ...blocked]).sort((a, b) => a[0] - b[0])) {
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
      const b = take(Math.min(MAX_CHUNK_MIN, rest), Math.min(i.minChunkMin ?? MIN_CHUNK_MIN, rest), due);
      if (!b) break;
      blocks.push({ kind: "task", ref_id: t.id, title: t.title, start: new Date(b[0]).toISOString(), end: new Date(b[1]).toISOString() });
      rest -= (b[1] - b[0]) / MIN;
    }
    if (rest > 0) unplaced.push({ kind: "task", ref_id: t.id, title: t.title, minutes: rest });
  }

  // Course-hours goals (hard): task blocks of the course count; study blocks top up the rest.
  const goals: GoalReport[] = [];
  const courseOf = new Map(i.tasks.map((t) => [t.id, (t.course ?? "").trim().toLowerCase()]));
  for (const cg of i.goals.courseHours ?? []) {
    const key = cg.course.trim().toLowerCase();
    const targetMin = Math.round(cg.hoursPerWeek * 60);
    let placedMin = blocks.filter((b) => b.kind === "task" && courseOf.get(b.ref_id) === key).reduce((t, b) => t + (ms(b.end) - ms(b.start)) / MIN, 0);
    while (placedMin < targetMin) {
      const rest = targetMin - placedMin;
      const b = take(Math.min(MAX_CHUNK_MIN, rest), Math.min(MIN_CHUNK_MIN, rest), to);
      if (!b) break;
      blocks.push({ kind: "course", ref_id: `course:${cg.course}`, title: `${cg.course} study`, start: new Date(b[0]).toISOString(), end: new Date(b[1]).toISOString() });
      placedMin += (b[1] - b[0]) / MIN;
    }
    if (placedMin >= targetMin) goals.push({ course: cg.course, targetMin, placedMin, met: true });
    else {
      unplaced.push({ kind: "course", ref_id: `course:${cg.course}`, title: `${cg.course} study`, minutes: targetMin - placedMin });
      goals.push({ course: cg.course, targetMin, placedMin, met: false, reason: shortReason(cg.course, placedMin, targetMin) });
    }
  }

  for (const j of i.jobs.filter((x) => x.lane === "work" && ACTIVE_JOB.includes(x.state))) {
    const b = take(MAX_CHUNK_MIN, MIN_JOB_MIN, to);
    if (b) blocks.push({ kind: "job", ref_id: j.id, title: j.title, start: new Date(b[0]).toISOString(), end: new Date(b[1]).toISOString() });
    else unplaced.push({ kind: "job", ref_id: j.id, title: j.title, minutes: MAX_CHUNK_MIN });
  }

  blocks.sort((a, b) => ms(a.start) - ms(b.start));
  return { blocks, unplaced, goals };

  /** Why a goal stopped short: the daily ceiling when it ran out before free time did, else free time. */
  function shortReason(course: string, placed: number, target: number): string {
    const freeLeft = slots.reduce((t, x) => t + Math.max(0, Math.floor((x.e - x.s) / MIN)), 0);
    const ceilLeft = [...left.values()].reduce((t, x) => t + x, 0);
    const head = `${course}: only ${placed} of ${target} minutes fit in the next ${i.days} days.`;
    if (ceilLeft < MIN_CHUNK_MIN || ceilLeft < freeLeft)
      return `${head} The daily ceiling of ${i.goals.dailyCeilingHours} h is used up; raise it or lower the goal.`;
    const limits = ["working hours"];
    if (i.goals.latestBlockTime) limits.push(`the latest block time ${i.goals.latestBlockTime}`);
    if (i.goals.sleep) limits.push(`sleep ${i.goals.sleep.start}-${i.goals.sleep.end}`);
    return `${head} Not enough free time inside ${limits.join(", ")} after busy time, protected times and earlier tasks.`;
  }
}
