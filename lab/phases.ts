// Phase machine A-D: pure. Moves on after K rounds without a gain above epsilon; a critic hint can send it back once per phase.
export type Phase = "A" | "B" | "C" | "D";
export type PhaseState = {
  phase: Phase; roundsWithoutImprovement: number; bestScore: number | null; plateaus: number; allPlateaued: boolean; returnedTo: Phase[];
  history: { round: number; phase: Phase; bestScore: number; improved: boolean; reliable: boolean }[];
};

const ORDER: Phase[] = ["A", "B", "C", "D"];

export const initialPhaseState = (): PhaseState => ({ phase: "A", roundsWithoutImprovement: 0, bestScore: null, plateaus: 0, allPlateaued: false, returnedTo: [], history: [] });

export function advancePhase(state: PhaseState, round: { bestScore: number; reliable: boolean; defects?: { phase_hint: Phase | null }[] }, opts: { K: number; epsilon: number }): PhaseState {
  const entry = (improved: boolean) => ({ round: state.history.length + 1, phase: state.phase, bestScore: round.bestScore, improved, reliable: round.reliable });
  if (!round.reliable) return { ...state, history: [...state.history, entry(false)] };
  const improved = state.bestScore === null || round.bestScore - state.bestScore > opts.epsilon;
  const s: PhaseState = {
    ...state, history: [...state.history, entry(improved)],
    bestScore: improved ? round.bestScore : state.bestScore, roundsWithoutImprovement: improved ? 0 : state.roundsWithoutImprovement + 1,
  };
  const cur = ORDER.indexOf(s.phase);
  const back = ORDER.find((p, i) => i < cur && !s.returnedTo.includes(p) && round.defects?.some((d) => d.phase_hint === p));
  if (back) return { ...s, phase: back, returnedTo: [...s.returnedTo, back], roundsWithoutImprovement: 0 };
  if (s.roundsWithoutImprovement >= opts.K) {
    s.plateaus++;
    s.roundsWithoutImprovement = 0;
    if (cur === 3) s.allPlateaued = true;
    else s.phase = ORDER[cur + 1];
  }
  return s;
}
