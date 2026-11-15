// STUB (RED phase): wrong on purpose.
export type LabEvent = { agent: string; model: string; cost_usd: number; tokens: { input: number; output: number; cache_read: number; cache_creation: number }; ms: number; ok: boolean };
export type LabClaudeOpts = { model: string; prompt?: string; stdin: string; schema?: object; cwd: string; tools?: string; allowedTools?: string; timeoutMs: number; agent?: string; bin?: string; extraEnv?: Record<string, string>; signal?: AbortSignal; onEvent?: (e: LabEvent) => void };
export type LabClaudeResult = { ok: boolean; value: unknown; usage?: { cost_usd: number }; error?: string; rateLimited: boolean };
export async function spawnLabClaude(_o: LabClaudeOpts): Promise<LabClaudeResult> {
  return { ok: false, value: null, error: "stub", rateLimited: false };
}
