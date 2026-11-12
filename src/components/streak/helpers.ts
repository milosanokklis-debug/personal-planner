export const MILESTONES = [3, 7, 30] as const;

/** Milestones earned at `count` (ascending) and the highest one (`current`, null if none). */
export function milestoneBadges(count: number): { earned: number[]; current: number | null } {
  const earned = MILESTONES.filter((m) => m <= count);
  return { earned, current: earned.length ? earned[earned.length - 1] : null };
}

export function didStreakIncrease(prev: number, next: number): boolean {
  return next > prev;
}

export function formatStreakLabel(n: number): string {
  return `${n} day streak`;
}
