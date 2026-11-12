import type { AgentContext, AgentResult } from "@/lib/agent/extractor";

// Stub: real implementation loads reviewer.md, spawns the Claude CLI and validates its output.
export async function runReviewer(_context: AgentContext): Promise<AgentResult> {
  return { ok: false, error: "not implemented" };
}
