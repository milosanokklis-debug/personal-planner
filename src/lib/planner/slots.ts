import type { Boundaries } from "./boundaries";

export type Slot = { start: string; end: string };
export type Period = { kind: "term" | "break" | "holiday" | "finals"; start: string; end: string };
export type SlotEvent = { start: string; end: string; all_day?: number | boolean };
export type FixedSession = { start: string; end: string };

export type FreeSlotsInput = {
  from: string;
  to: string;
  tz: string;
  events: SlotEvent[];
  fixedSessions: FixedSession[];
  boundaries: Boundaries;
  periods: Period[];
};

/** STUB (red phase). */
export function freeSlots(_input: FreeSlotsInput): Slot[] {
  return [];
}
