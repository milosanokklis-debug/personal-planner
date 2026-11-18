/** Every tunable placement number in one place. Defaults are the values the planner has always used. */
export type PlacementConfig = {
  travelMin: number; freeMin: number; floorMin: number; weeklyMin: number; chunkMin: number; chunkMax: number; mergedMaxMin: number;
  maxFreeMin: number; freezeMs: number; taskHorizonDays: number; defaultEstimateMin: number;
  /** Minimum minutes between the end of one meal and the start of the next on the same day (breakfast, lunch, dinner). */
  mealGapMin: number;
  /** Meals further apart than this (end of one to start of the next, same day) get a "meal-gap" warning. */
  longMealGapMin: number;
  /** Merged homework/task blocks name up to this many assignments in their title; 0 keeps "Homework time" / "Task time" (default 3). */
  blockTitleItems: number;
  /** Minimum minutes between two task work blocks. */
  breakMin: number;
};

export const DEFAULT_PLACEMENT_CONFIG: PlacementConfig = {
  travelMin: 15, freeMin: 10, floorMin: 60, weeklyMin: 120, chunkMin: 45, chunkMax: 90, mergedMaxMin: 180,
  maxFreeMin: 240, freezeMs: 3 * 3600000, taskHorizonDays: 14, defaultEstimateMin: 45, mealGapMin: 90,
  longMealGapMin: 330, blockTitleItems: 3, breakMin: 15,
};

export const placementConfig = (c?: Partial<PlacementConfig>): PlacementConfig => ({ ...DEFAULT_PLACEMENT_CONFIG, ...c });
