import type { PlacementConfig } from "./config";
import type { Period } from "../slots";

export type { Period };

export type SessionCategory = "fixed" | "soft" | "routine" | "task" | "project" | "free";

export type FrozenSession = { category: SessionCategory; title: string; start: string; end: string; ref: string; /** Work goal that owns this session (keys the block `job:<id>`). */ goalId?: string; location?: string; /** Merged task block: minutes credited to each carried to-do. */ credits?: { ref: string; minutes: number }[] };
export type TimedItem = { ref: string; title: string; start: string; end: string; location?: string };
export type RoutineKind = "sleep" | "meal" | "shower" | "workout" | (string & {});

export type Routine = {
  ref: string;
  kind: RoutineKind;
  title: string;
  /** Local wall-clock "HH:MM"; windowStart > windowEnd means the window crosses midnight (sleep). */
  windowStart: string;
  windowEnd: string;
  minMin: number;
  targetMin?: number;
  perWeek?: number;
  /** Preferred local start "HH:MM"; the window is only a preference around it. */
  prefer?: string;
};

export type PlaceTask = {
  ref: string;
  title: string;
  deadline: string;
  estimateMin: number;
  priority: number;
  area?: string;
  kind?: string;
  maintenance?: boolean;
};

export type PlaceProject = { ref: string; title: string; deadline?: string; weeklyMinMin?: number; area?: string };

export type PlaceProfile = { bestHours: { start: string; end: string }; freeFloorMin?: number };

/** A weekly time window for one kind of task work (days: 0 = Sunday .. 6 = Saturday; minutes from local midnight). */
export type TaskBlock = { kind: string; days: number[]; startMin: number; endMin: number; maxBlockMin?: number };

export type PlaceInput = {
  window: { start: string; end: string };
  tz?: string;
  now: string;
  frozen: FrozenSession[];
  fixed: TimedItem[];
  soft: TimedItem[];
  routines: Routine[];
  tasks: PlaceTask[];
  projects: PlaceProject[];
  periods: Period[];
  profile: PlaceProfile;
  priorityRank: Record<string, number>;
  estimateRatios: Record<string, number>;
  bufferMin: number;
  /** Night bound (local "HH:MM"; start > end wraps midnight). Nothing is placed in it, and no sleep block is made for it. Set only when no sleep routine is stored. */
  night?: { start: string; end: string };
  /** Where task work may go; without any, no task work is placed. */
  taskBlocks?: TaskBlock[];
  /** Weekly free-time goal in minutes; defaults to 7 x the profile floor. */
  freeGoalMin?: number;
  /** Tunable placement numbers; defaults apply when absent. */
  config?: PlacementConfig;
};

export type PlacedItem = { ref: string; title: string; minutes: number };
export type BlockKey = "homework" | "task" | "meal" | "sleep" | "shower" | "exercise" | "routine" | "project" | "free" | "soft" | `job:${string}`;

export type PlacedBlock = {
  category: SessionCategory;
  title: string;
  start: string;
  end: string;
  ref?: string;
  label?: string;
  /** Task blocks: the chunks merged into this block, in order; minutes sum to the block length. */
  items?: PlacedItem[];
  blockKey?: BlockKey;
};

export type PlaceWarning = { code: string; text: string; date?: string; ref?: string };
export type AtRisk = { ref: string; deadline: string };
export type Cut = { stage: "free" | "project" | "routine"; ref?: string; minutes: number };

export type PlaceResult = {
  blocks: PlacedBlock[];
  warnings: PlaceWarning[];
  atRisk: AtRisk[];
  cuts: Cut[];
  softNeedsAnswer: string[];
};

export type ViolationCode = "overlap" | "task-past-deadline" | "routine-missing";
export type ViolationSeverity = "error" | "warning";
export type Violation = {
  code: ViolationCode;
  severity: ViolationSeverity;
  text: string;
  ref?: string;
  date?: string;
  /** Overlaps only: true when at least one block involved was placed by the planner (not frozen, fixed or soft). */
  placed?: boolean;
};
