import { claudeBin, envelopeValue, isolationArgs, spawnClaude } from "@/lib/agent/cli";
import { loadInstruction } from "@/lib/agent/instructions";
import type { DocAgent } from "./extract";
import { HAIKU_INSTRUCTION, SONNET_INSTRUCTION } from "./instructions";

const TIMEOUT_MS = 120_000;

/** Built-in instructions come from the editable .md files; any other instruction is used as given. */
async function instructionText(model: "haiku" | "sonnet", given: string): Promise<string> {
  const builtin = model === "haiku" ? HAIKU_INSTRUCTION : SONNET_INSTRUCTION;
  if (given !== builtin) return given;
  const r = await loadInstruction(model === "haiku" ? "doc-extractor" : "doc-reconciler");
  return r.ok ? r.text : given;
}

/** Production DocAgent: one claude -p call per request, no tools, input on stdin. Never throws. */
export function createDocAgent(): DocAgent {
  return async (req) => {
    try {
      const args = [
        "-p", await instructionText(req.model, req.instruction),
        "--model", req.model,
        "--output-format", "json",
        "--tools", "",
        ...isolationArgs(),
        "--json-schema", JSON.stringify(req.schema),
      ];
      const r = await spawnClaude(claudeBin(), args, req.input, TIMEOUT_MS);
      if (!r.ok) return { ok: false, error: r.error };
      return envelopeValue(r.stdout);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  };
}
