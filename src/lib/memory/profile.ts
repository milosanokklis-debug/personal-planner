import type { Db } from "@/lib/db";

export type Routine = { start: string; end: string; minMin: number };
export type Profile = {
  sleep: { start: string; end: string; minHours: number };
  routines: Record<"breakfast" | "lunch" | "dinner" | "shower" | "workout", Routine>;
  freeFloorMin: number;
  bestHours: { start: string; end: string };
  projectWeeklyMinMin?: number;
  travelBufferMin?: number;
  [k: string]: unknown;
};

export const DEFAULT_PROFILE = {} as Profile;
export function getProfile(_db: Db, _userId: string): Profile { return {} as Profile; }
export function setProfile(_db: Db, _userId: string, _patch: Record<string, unknown>): Profile { return {} as Profile; }
