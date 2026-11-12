export type AgentContext = { now: string; marker: string };

export type AgentResult = { ok: true; data: unknown } | { ok: false; error: string };

// Stub: real implementation loads extractor.md, spawns the Claude CLI and validates its output.
export async function runExtractor(_context: AgentContext): Promise<AgentResult> {
  return { ok: false, error: "not implemented" };
}
