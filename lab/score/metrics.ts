import type { CalBlock, GateRun } from "./gate";

export type Metrics = {
  deadlineSlack: { minH: number; medianH: number } | null;
  mealSleepHit: number;
  freeFloorMet: number;
  blockSizeShare: number;
  fragmentation: { shortBlocksPerDay: number; gaps: number };
  churn: number | null;
  score: number;
};

// RED stub: zeros.
export function metrics(_run: GateRun, _prev?: CalBlock[]): Metrics {
  return { deadlineSlack: null, mealSleepHit: 0, freeFloorMet: 0, blockSizeShare: 0, fragmentation: { shortBlocksPerDay: 0, gaps: 0 }, churn: null, score: 0 };
}
