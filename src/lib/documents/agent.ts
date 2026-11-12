import { claudeBin, envelopeValue, isolationArgs, spawnClaude } from "@/lib/agent/cli";
import { loadInstruction } from "@/lib/agent/instructions";
import type { DocAgent } from "./extract";

const TIMEOUT_MS = 120_000;

/** Production DocAgent: one claude -p call per request, no tools, input on stdin. Never throws. */
export function createDocAgent(): DocAgent {
  return async (req) => {
    try {
      // The .md files are the only source of the built-in prompts; an explicit instruction overrides them.
      const ins = req.instruction
        ? { ok: true as const, text: req.instruction }
        : await loadInstruction(req.model === "haiku" ? "doc-extractor" : "doc-reconciler");
      if (!ins.ok) return { ok: false, error: ins.error };
      const args = [
        "-p", ins.text,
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
