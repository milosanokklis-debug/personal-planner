import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type InstructionName = "extractor" | "reviewer" | "doc-extractor" | "doc-reconciler" | "goals-autofill" | "conflict-resolver";

export type InstructionResult = { ok: true; text: string } | { ok: false; error: string };

/** Reads <PLANNER_INSTRUCTIONS_DIR or cwd/src/lib/agent/instructions>/<name>.md from disk on every call (no cache). */
export async function loadInstruction(name: InstructionName): Promise<InstructionResult> {
  const dir = process.env.PLANNER_INSTRUCTIONS_DIR || join(process.cwd(), "src/lib/agent/instructions");
  const file = `${name}.md`;
  try {
    const text = await readFile(join(dir, file), "utf8");
    if (!text.trim()) return { ok: false, error: `instruction file ${file} is empty` };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, error: `instruction file ${file} could not be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}
