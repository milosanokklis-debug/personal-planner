import type { PlaceInput, PlaceResult } from "./types";

/** STUB (red phase): the placement engine is not implemented yet. */
export function place(_input: PlaceInput): PlaceResult {
  return { blocks: [], warnings: [], atRisk: [], cuts: [], softNeedsAnswer: [] };
}
