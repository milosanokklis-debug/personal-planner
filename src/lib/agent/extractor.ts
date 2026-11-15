import { arr, claudeBin, obj, envelopeValue, isolationArgs, spawnClaude, type Usage } from "@/lib/agent/cli";
import { loadInstruction, type InstructionName } from "@/lib/agent/instructions";

export type AgentContext = { now: string; [k: string]: unknown };
export type AgentResult<T = unknown> = { ok: true; data: T; usage?: Usage } | { ok: false; error: string; usage?: Usage };
/** usage is non-enumerable so result shapes compared with toEqual (and JSON) stay as before; read it as r.usage. */
const withUsage = <R extends object>(r: R, usage?: Usage): R => (usage ? Object.defineProperty(r, "usage", { value: usage }) : r);
export type StageModel = "haiku" | "sonnet" | "opus";
export type StageOpts = { model?: StageModel };
export type ExtractorOpts = StageOpts & { limits?: { events?: number; emails?: number } };

const MAXS = 500;

export const str = (v: unknown, p: string, max = MAXS): string => {
  if (typeof v !== "string" || v.length > max) throw new Error(`${p} must be a string of at most ${max} characters`);
  return v;
};
export const strOrNull = (v: unknown, p: string, max = MAXS): string | null => (v === null ? null : str(v, p, max));
export const oneOf = <T extends string>(v: unknown, p: string, set: readonly T[]): T => {
  if (typeof v !== "string" || !(set as readonly string[]).includes(v)) throw new Error(`${p} must be one of ${set.join(", ")}`);
  return v as T;
};
const isoOrNull = (v: unknown, p: string): string | null => {
  const s = strOrNull(v, p);
  if (s !== null && Number.isNaN(Date.parse(s))) throw new Error(`${p} must be an ISO date-time or null`);
  return s;
};
export const num = (v: unknown, p: string, min: number, max: number, integer = false): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max || (integer && !Number.isInteger(v))) {
    throw new Error(`${p} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}`);
  }
  return v;
};

const S = (max = MAXS) => ({ type: "string", maxLength: max });
const nullableS = { type: ["string", "null"], maxLength: MAXS };
export const QUESTION_PROPS = { kind: S(50), ref_type: S(50), ref_id: S(200), prompt: S() };
export const QUESTION_REQUIRED = ["kind", "ref_type", "ref_id", "prompt"];

export type Extraction = {
  events: { event_id: string; class: "essential" | "optional" | "noise" | "ask"; reason: string; confidence: number }[];
  tasks: {
    source: "email" | "canvas";
    ref: string;
    title: string;
    due_at: string | null;
    estimate_min: number;
    priority: number;
    area: string | null;
    explainer: string | null;
    link: string | null;
    chunks?: number[];
  }[];
  questions: { kind: string; ref_type: string; ref_id: string; prompt: string }[];
  profile_suggestions: { text: string }[];
};

export const EXTRACTOR_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    events: {
      type: "array",
      maxItems: 150,
      items: {
        type: "object",
        properties: {
          event_id: S(200),
          class: { enum: ["essential", "optional", "noise", "ask"] },
          reason: S(),
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
        required: ["event_id", "class", "reason", "confidence"],
      },
    },
    tasks: {
      type: "array",
      maxItems: 100,
      items: {
        type: "object",
        properties: {
          source: { enum: ["email", "canvas"] },
          ref: S(200),
          title: S(200),
          due_at: nullableS,
          estimate_min: { type: "integer", minimum: 1, maximum: 10000 },
          priority: { type: "integer", minimum: 0, maximum: 3 },
          area: nullableS,
          explainer: nullableS,
          link: { type: ["string", "null"], maxLength: 2000 },
          chunks: { type: "array", maxItems: 50, items: { type: "integer", minimum: 45, maximum: 90 } },
        },
        required: ["source", "ref", "title", "due_at", "estimate_min", "priority", "area", "explainer", "link"],
      },
    },
    questions: {
      type: "array",
      maxItems: 20,
      items: { type: "object", properties: QUESTION_PROPS, required: QUESTION_REQUIRED },
    },
    profile_suggestions: {
      type: "array",
      maxItems: 20,
      items: { type: "object", properties: { text: S() }, required: ["text"] },
    },
  },
  required: ["events", "tasks", "questions", "profile_suggestions"],
};

export const parseQuestion = (x: unknown, p: string, kinds?: readonly string[]) => {
  const o = obj(x, p);
  return {
    kind: kinds ? oneOf(o.kind, `${p}.kind`, kinds) : str(o.kind, `${p}.kind`, 50),
    ref_type: str(o.ref_type, `${p}.ref_type`, 50),
    ref_id: str(o.ref_id, `${p}.ref_id`, 200),
    prompt: str(o.prompt, `${p}.prompt`),
  };
};

export function parseExtraction(input: unknown): Extraction {
  const r = obj(input, "output");
  const events = arr(r.events, "events", 150).map((x, i) => {
    const p = `events[${i}]`;
    const o = obj(x, p);
    const cls = oneOf(o.class, `${p}.class`, ["essential", "optional", "noise", "ask"] as const);
    const confidence = num(o.confidence, `${p}.confidence`, 0, 1);
    return {
      event_id: str(o.event_id, `${p}.event_id`, 200),
      class: cls === "essential" && confidence < 0.6 ? ("ask" as const) : cls,
      reason: str(o.reason, `${p}.reason`),
      confidence,
    };
  });
  const tasks = arr(r.tasks, "tasks", 100).map((x, i) => {
    const p = `tasks[${i}]`;
    const o = obj(x, p);
    const t: Extraction["tasks"][number] = {
      source: oneOf(o.source, `${p}.source`, ["email", "canvas"] as const),
      ref: str(o.ref, `${p}.ref`, 200),
      title: str(o.title, `${p}.title`, 200),
      due_at: isoOrNull(o.due_at, `${p}.due_at`),
      estimate_min: num(o.estimate_min, `${p}.estimate_min`, 1, 10000, true),
      priority: num(o.priority, `${p}.priority`, 0, 3, true),
      area: strOrNull(o.area, `${p}.area`),
      explainer: strOrNull(o.explainer, `${p}.explainer`),
      link: strOrNull(o.link, `${p}.link`, 2000),
    };
    if (o.chunks !== undefined) t.chunks = arr(o.chunks, `${p}.chunks`, 50).map((c, j) => num(c, `${p}.chunks[${j}]`, 45, 90, true));
    return t;
  });
  const questions = arr(r.questions, "questions", 20).map((x, i) => parseQuestion(x, `questions[${i}]`));
  const profile_suggestions = arr(r.profile_suggestions, "profile_suggestions", 20).map((x, i) => ({
    text: str(obj(x, `profile_suggestions[${i}]`).text, `profile_suggestions[${i}].text`),
  }));
  return { events, tasks, questions, profile_suggestions };
}

/** Shared by both runners: load instruction, spawn hermetic Sonnet, unwrap and validate. Never throws. */
export async function runJudgment<T>(
  name: InstructionName,
  context: unknown,
  schema: Record<string, unknown>,
  parse: (v: unknown) => T,
  timeoutMs = 240000,
  model: StageModel = "sonnet",
): Promise<AgentResult<T>> {
  try {
    const ins = await loadInstruction(name);
    if (!ins.ok) return { ok: false, error: ins.error };
    const args = [
      "-p", ins.text,
      "--model", model,
      "--output-format", "json",
      "--tools", "",
      ...isolationArgs(),
      "--json-schema", JSON.stringify(schema),
    ];
    const r = await spawnClaude(claudeBin(), args, JSON.stringify(context), timeoutMs);
    if (!r.ok) return { ok: false, error: r.error };
    const v = envelopeValue(r.stdout, model);
    if (!v.ok) return withUsage({ ok: false, error: v.error }, v.usage);
    try {
      return withUsage({ ok: true, data: parse(v.value) }, v.usage);
    } catch (e) {
      return withUsage({ ok: false, error: `invalid ${name} output: ${e instanceof Error ? e.message : String(e)}` }, v.usage);
    }
  } catch (e) {
    return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function runExtractor(context: AgentContext, opts: ExtractorOpts = {}): Promise<AgentResult<Extraction>> {
  const { events, emails } = opts.limits ?? {};
  const cap = (k: string, n?: number) => (n !== undefined && Array.isArray(context[k]) ? { [k]: (context[k] as unknown[]).slice(0, n) } : {});
  return runJudgment("extractor", { ...context, ...cap("events", events), ...cap("emails", emails) }, EXTRACTOR_SCHEMA, parseExtraction, undefined, opts.model);
}
