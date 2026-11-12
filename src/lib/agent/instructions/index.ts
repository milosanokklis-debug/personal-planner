export type InstructionName = "extractor" | "reviewer";

export type InstructionResult = { ok: true; text: string } | { ok: false; error: string };

// Stub: real implementation reads <PLANNER_INSTRUCTIONS_DIR or repo dir>/<name>.md on every call.
export async function loadInstruction(_name: InstructionName): Promise<InstructionResult> {
  return { ok: false, error: "not implemented" };
}
