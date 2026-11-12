export type StreakResult = {
  current: number;
  best: number;
  milestone: number | null;
  lastDay: string | null;
  frozenDays: string[];
  freezeUsedWeek: string | null;
};

// RED-phase stubs: deliberately wrong values.
export function etDay(_iso: string): string {
  return "";
}

export function computeStreak(_days: Set<string>, _today: string): StreakResult {
  return { current: 0, best: 0, milestone: null, lastDay: null, frozenDays: [], freezeUsedWeek: null };
}
