export type NoWork = { days: number[]; start: string; end: string };
export type Boundaries = {
  tz: string;
  sleepStart: string;
  sleepEnd: string;
  noWork: NoWork[];
  bufferMin: number;
};

/** STUB (red phase). */
export function parseBoundaries(_prefs: unknown): Boundaries {
  return { tz: "", sleepStart: "", sleepEnd: "", noWork: [], bufferMin: 0 };
}
