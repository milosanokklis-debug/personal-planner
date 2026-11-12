// STUB (TDD red phase, step 3): real implementation comes in the green phase.
export type Plan = {
  sessions: {
    add: {
      goal_id: number | null;
      title: string;
      start: string;
      end: string;
      todos: {
        title: string;
        priority: number;
        explainer?: string;
        source_ref?: { type: "event" | "email"; id: string };
      }[];
    }[];
    move: { session_id: number; start: string; end: string }[];
    drop: { session_id: number }[];
  };
  memories: { kind: "decision" | "boundary" | "preference"; content: string }[];
  notes?: string;
};

export type PlanResult = { ok: true; plan: Plan } | { ok: false; error: string };

export const PLAN_JSON_SCHEMA: Record<string, unknown> = {};

export function validatePlan(_input: unknown): PlanResult {
  return { ok: false, error: "not implemented" };
}

export async function runClaude(_opts: { bin?: string; context: unknown; timeoutMs?: number }): Promise<PlanResult> {
  return { ok: false, error: "not implemented" };
}
