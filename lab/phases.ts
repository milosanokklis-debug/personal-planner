// STUB (red phase): phase machine A-D. Real implementation lands in green.
export type Phase = "A" | "B" | "C" | "D";
export type PhaseState = {
  phase: Phase; roundsWithoutImprovement: number; bestScore: number | null; plateaus: number; allPlateaued: boolean; returnedTo: Phase[];
  history: { round: number; phase: Phase; bestScore: number; improved: boolean; reliable: boolean }[];
};

export const initialPhaseState = (): PhaseState => ({ phase: "A", roundsWithoutImprovement: 0, bestScore: null, plateaus: 0, allPlateaued: false, returnedTo: [], history: [] });

export function advancePhase(state: PhaseState, _round: { bestScore: number; reliable: boolean; defects?: { phase_hint: Phase | null }[] }, _opts: { K: number; epsilon: number }): PhaseState {
  return state;
}
