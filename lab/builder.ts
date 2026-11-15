// STUB (red phase): lab builder, test-diff check and pre-checks. Real implementation lands in green.
import type { Candidate } from "./candidate";
import type { Defect } from "./critic";
import type { Phase } from "./phases";

export type CheckRunner = (cmd: string[], cwd: string) => Promise<{ ok: boolean; output: string }>;
export type BuilderProposal = { candidate: Candidate; codeChanged: boolean; promptChanges: { file: string; note: string }[] };
export type BuilderOpts = {
  worktree: string; phase: Phase; parent: Candidate; candidatesPerRound: number;
  leaderboard: { id: string; phase: Phase; score: number }[];
  tuning: { scenario: { id: string; split: "tuning" | "heldout" }; candidateId: string; metrics: unknown; defects: Defect[] }[];
  claude?: { bin?: string; extraEnv?: Record<string, string> }; signal?: AbortSignal;
};

export async function runBuilder(_o: BuilderOpts): Promise<{ ok: boolean; error?: string; proposals: BuilderProposal[] }> {
  return { ok: true, proposals: [] };
}
export const checkTestDiff = (_diff: string): { ok: boolean; reason?: string } => ({ ok: true });
export async function precheckCandidate(_o: { worktree: string; runner?: CheckRunner }): Promise<{ ok: boolean; reason?: string }> {
  return { ok: true };
}
export type Proposal = BuilderProposal;
export async function runChecked<T>(o: { worktree: string; runner?: CheckRunner; proposal: Proposal; run: (p: Proposal) => Promise<T> }): Promise<{ status: "failed"; reason: string } | { status: "ran"; result: T }> {
  return { status: "ran", result: await o.run(o.proposal) };
}
