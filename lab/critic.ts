// Blind critic: scores calendars without seeing candidate identity, in a seeded shuffled order under opaque letters.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { spawnLabClaude, type LabEvent } from "./claude";
import { loadRubric, type Rubric } from "./rubric";

export type CriticItem = { scenarioKind: string; calendar: { title: string; category: string; start: string; end: string }[]; warnings: string[]; questions: unknown[]; candidate?: string; [k: string]: unknown };
export type Defect = { block_ref?: string; start?: string; criterion: string; text: string; phase_hint: "A" | "B" | "C" | "D" | null };
export type CriticResult = { scores: Record<string, number>; mean: number; defects: Defect[]; stress_scenarios: { description: string; now?: string; change: string }[] } | { scores: null; mean: null; defects: []; stress_scenarios: [] };
export type CriticOpts = { seed: number; rubric?: Rubric; cwd: string; claude?: { bin?: string; extraEnv?: Record<string, string>; signal?: AbortSignal; onEvent?: (e: LabEvent) => void; timeoutMs?: number } };

const PROMPT = fileURLToPath(new URL("./prompts/critic.md", import.meta.url));
const PHASES = ["A", "B", "C", "D"];
const NULL: CriticResult = { scores: null, mean: null, defects: [], stress_scenarios: [] };

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rec = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const str = (v: unknown): v is string => typeof v === "string";
const defectOk = (d: Rec): boolean => d && typeof d === "object" && str(d.criterion) && str(d.text) && (d.phase_hint === null || PHASES.includes(d.phase_hint)) && (d.block_ref === undefined || str(d.block_ref)) && (d.start === undefined || str(d.start));
const stressOk = (s: Rec): boolean => s && typeof s === "object" && str(s.description) && str(s.change) && (s.now === undefined || str(s.now));

/** Returns the per-label results, or null when the reply breaks the schema. */
function validate(raw: unknown, labels: string[], ids: string[]): Map<string, CriticResult> | null {
  const v = raw as { results?: Rec[] } | null;
  if (!v || !Array.isArray(v.results) || v.results.length !== labels.length) return null;
  const out = new Map<string, CriticResult>();
  for (const r of v.results) {
    if (!r || !labels.includes(r.label) || out.has(r.label) || !r.scores || typeof r.scores !== "object") return null;
    if (!ids.every((id) => Number.isInteger(r.scores[id]) && r.scores[id] >= 1 && r.scores[id] <= 5)) return null;
    if (!Array.isArray(r.defects) || !r.defects.every((d) => defectOk(d) && ids.includes(d.criterion)) ||!Array.isArray(r.stress_scenarios) || !r.stress_scenarios.every(stressOk)) return null;
    const scores = Object.fromEntries(ids.map((id) => [id, r.scores[id] as number]));
    out.set(r.label, { scores, mean: ids.reduce((s, id) => s + scores[id], 0) / ids.length, defects: r.defects, stress_scenarios: r.stress_scenarios });
  }
  return out;
}

export async function scoreCalendars(items: CriticItem[], o: CriticOpts): Promise<CriticResult[]> {
  const rubric = o.rubric ?? loadRubric();
  const ids = rubric.criteria.map((c) => c.id);
  const rnd = mulberry32(o.seed);
  const order = items.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  const labels = order.map((_, p) => String.fromCharCode(65 + p));
  // Only these fields reach the model: no candidate id, manifest, cost or model names.
  const cals = order.map((idx, p) => {
    const it = items[idx];
    const blocks = it.calendar.map((b) => `- ${b.start} to ${b.end} [${b.category}] ${b.title}`).join("\n") || "(no blocks)";
    return `=== Calendar ${labels[p]} ===\nScenario: ${it.scenarioKind}\nBlocks:\n${blocks}\nWarnings: ${JSON.stringify(it.warnings)}\nQuestions: ${JSON.stringify(it.questions)}`;
  });
  const stdin = `Criteria:\n${rubric.criteria.map((c) => `- ${c.id}: ${c.title}`).join("\n")}\n\n${cals.join("\n\n")}\n`;
  const schema = {
    type: "object", required: ["results"], additionalProperties: false,
    properties: { results: { type: "array", items: {
      type: "object", required: ["label", "scores", "defects", "stress_scenarios"], additionalProperties: false,
      properties: {
        label: { type: "string", enum: labels },
        scores: { type: "object", required: ids, additionalProperties: false, properties: Object.fromEntries(ids.map((id) => [id, { type: "integer", minimum: 1, maximum: 5 }])) },
        defects: { type: "array", items: { type: "object", required: ["criterion", "text", "phase_hint"], properties: { block_ref: { type: "string" }, start: { type: "string" }, criterion: { type: "string" }, text: { type: "string" }, phase_hint: { enum: [...PHASES, null] } } } },
        stress_scenarios: { type: "array", items: { type: "object", required: ["description", "change"], properties: { description: { type: "string" }, now: { type: "string" }, change: { type: "string" } } } },
      } } } },
  };
  const prompt = readFileSync(PROMPT, "utf8");
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await spawnLabClaude({ model: "opus", prompt, stdin, schema, cwd: o.cwd, tools: "", timeoutMs: o.claude?.timeoutMs ?? 600_000, agent: "critic", ...o.claude });
    const byLabel = r.ok ? validate(r.value, labels, ids) : null;
    if (byLabel) {
      const res: CriticResult[] = items.map(() => NULL);
      order.forEach((idx, p) => (res[idx] = byLabel.get(labels[p])!));
      return res;
    }
    if (r.rateLimited) break; // aborted: retrying would only re-enter back-off
  }
  return items.map(() => NULL);
}
