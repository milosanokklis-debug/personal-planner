import { localOf, type CalBlock, type GateRun } from "./gate";

export type Metrics = {
  deadlineSlack: { minH: number; medianH: number } | null;
  mealSleepHit: number;
  freeFloorMet: number;
  blockSizeShare: number;
  fragmentation: { shortBlocksPerDay: number; gaps: number };
  churn: number | null;
  score: number;
};

/** Fixed weights; lab/rubric.md lists the same numbers. They sum to 1. */
export const METRIC_WEIGHTS = { mealSleepHit: 0.3, freeFloorMet: 0.2, blockSizeShare: 0.2, deadlineSlack: 0.1, fragmentation: 0.1, stability: 0.1 } as const;
const SHORT_MIN = 25;
const GAP_MIN = 30;
const ms = (s: string) => Date.parse(s);
const mins = (c: CalBlock) => (ms(c.end) - ms(c.start)) / 60000;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

export function metrics(run: GateRun, prev?: CalBlock[]): Metrics {
  const { calendar: cal, inputs: inp } = run;
  const tz = inp.tz ?? "UTC";
  const days: string[] = [];
  for (let t = ms(inp.window.start); t < ms(inp.window.end); t += 86400000) days.push(localOf(new Date(t).toISOString(), tz).day);
  const nDays = Math.max(1, days.length);
  // shortcut: a block counts toward the local day it starts on, not split across midnight; upgrade if night blocks matter.
  const byDay = (c: CalBlock) => localOf(c.start, tz).day;

  const slacks = inp.tasks.flatMap((t) => {
    const ends = cal.filter((c) => c.ref === t.ref).map((c) => ms(c.end));
    return t.due && ends.length ? [(ms(t.due) - Math.max(...ends)) / 3600000] : [];
  }).sort((a, b) => a - b);
  const deadlineSlack = slacks.length ? { minH: slacks[0], medianH: (slacks[(slacks.length - 1) >> 1] + slacks[slacks.length >> 1]) / 2 } : null;

  const rs = inp.routines.filter((r) => r.kind === "sleep" || r.kind === "meal");
  let hits = 0;
  for (const r of rs) hits += new Set(cal.filter((c) => c.ref === r.ref).map(byDay)).size;
  const mealSleepHit = rs.length ? clamp(hits / (rs.length * nDays)) : 1;

  const busy = new Map<string, number>();
  for (const c of cal) busy.set(byDay(c), (busy.get(byDay(c)) ?? 0) + mins(c));
  const freeFloorMet = days.filter((d) => 1440 - (busy.get(d) ?? 0) >= inp.freeFloorMin).length / nDays;

  const tasks = cal.filter((c) => c.category === "task");
  const blockSizeShare = tasks.length ? tasks.filter((c) => mins(c) >= inp.chunk.minMin && mins(c) <= inp.chunk.maxMin).length / tasks.length : 1;

  const sorted = [...cal].sort((a, b) => ms(a.start) - ms(b.start));
  let gaps = 0;
  for (let i = 1; i < sorted.length; i++) {
    const g = (ms(sorted[i].start) - ms(sorted[i - 1].end)) / 60000;
    if (g > 0 && g < GAP_MIN) gaps++;
  }
  const fragmentation = { shortBlocksPerDay: cal.filter((c) => mins(c) < SHORT_MIN).length / nDays, gaps };

  const key = (c: CalBlock) => `${c.ref ?? c.title}|${ms(c.start)}|${ms(c.end)}`;
  const old = prev && new Set(prev.map(key));
  const churn = old ? (cal.length ? cal.filter((c) => !old.has(key(c))).length / cal.length : 0) : null;

  const W = METRIC_WEIGHTS;
  const score = clamp(
    W.mealSleepHit * mealSleepHit + W.freeFloorMet * freeFloorMet + W.blockSizeShare * blockSizeShare +
    W.deadlineSlack * (deadlineSlack ? clamp(deadlineSlack.minH / 24) : 1) + // a day early is full marks
    W.fragmentation * (1 / (1 + fragmentation.shortBlocksPerDay)) + W.stability * (churn === null ? 1 : 1 - churn),
  );
  return { deadlineSlack, mealSleepHit, freeFloorMet, blockSizeShare, fragmentation, churn, score };
}
