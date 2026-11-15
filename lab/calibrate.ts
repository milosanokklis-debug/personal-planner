/** Anchor drift: reliable while the critic's anchor score stays within tolerance of the baseline. */
export const checkAnchor = (baseline: number, current: number, tolerance: number): { reliable: boolean; delta: number } => {
  const delta = current - baseline;
  return { reliable: Math.abs(delta) <= tolerance + 1e-9, delta };
};

/** A model-suggested stress scenario is kept only when the plain-code gate passes on it. */
export const acceptStressScenario = (g: { pass: boolean; reasons: string[] }): { accept: boolean; reason: string } => ({ accept: g.pass, reason: g.reasons.join("; ") });
