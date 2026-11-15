// Candidate manifest: one planner configuration (stages, placement, prompts) the harness can run.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PLACEMENT_CONFIG, type PlacementConfig } from "@/lib/planner/place/config";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
type Stage = { enabled: boolean; model: "haiku" | "sonnet" | "opus" };

export type Candidate = {
  id: string;
  parent: string | null;
  phase: "A" | "B" | "C" | "D";
  stages: { extractor: Stage; reviewer: Stage; conflict: Stage };
  placement: PlacementConfig;
  limits?: { events?: number; emails?: number };
  /** Relative to the candidate dir. */
  instructionsDir: string;
  gitSha: string;
  rationale: string;
};

const gitSha = (): string => {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || "unknown";
  } catch {
    return "unknown";
  }
};

export function productionCandidate(): Candidate {
  const on: Stage = { enabled: true, model: "sonnet" };
  return {
    id: "production", parent: null, phase: "A",
    stages: { extractor: { ...on }, reviewer: { ...on }, conflict: { ...on } },
    placement: { ...DEFAULT_PLACEMENT_CONFIG }, instructionsDir: "instructions", gitSha: gitSha(),
    rationale: "Baseline: the production planner configuration and prompts as committed.",
  };
}

export async function writeCandidate(dir: string, m: Candidate): Promise<void> {
  mkdirSync(dir, { recursive: true });
  cpSync(join(ROOT, "src/lib/agent/instructions"), join(dir, m.instructionsDir), { recursive: true });
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(m, null, 2));
}

export async function readCandidate(dir: string): Promise<Candidate> {
  return JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Candidate;
}
