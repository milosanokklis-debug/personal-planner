// STUB (RED phase): wrong on purpose.
import type { Rubric } from "./rubric";
import type { LabEvent } from "./claude";
export type CriticItem = { scenarioKind: string; calendar: { title: string; category: string; start: string; end: string }[]; warnings: string[]; questions: unknown[]; candidate?: string; [k: string]: unknown };
export type Defect = { block_ref?: string; start?: string; criterion: string; text: string; phase_hint: "A" | "B" | "C" | "D" | null };
export type CriticResult = { scores: Record<string, number>; mean: number; defects: Defect[]; stress_scenarios: { description: string; now?: string; change: string }[] } | { scores: null; mean: null; defects: []; stress_scenarios: [] };
export type CriticOpts = { seed: number; rubric?: Rubric; cwd: string; claude?: { bin?: string; extraEnv?: Record<string, string>; signal?: AbortSignal; onEvent?: (e: LabEvent) => void; timeoutMs?: number } };
export async function scoreCalendars(items: CriticItem[], _o: CriticOpts): Promise<CriticResult[]> {
  return items.map(() => ({ scores: null, mean: null, defects: [], stress_scenarios: [] }));
}
