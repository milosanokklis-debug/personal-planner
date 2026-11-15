export type Rubric = {
  version: string;
  criteria: { id: string; title: string }[];
  bar: Record<string, number>;
  K: number;
  tolerance: number;
  candidatesPerRound: number;
  hash: string;
};

// RED stub: empty rubric.
export function loadRubric(_path?: string): Rubric {
  return { version: "", criteria: [], bar: {}, K: 0, tolerance: 0, candidatesPerRound: 0, hash: "" };
}
