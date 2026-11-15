import { arr, obj } from "@/lib/agent/cli";
import {
  QUESTION_PROPS,
  QUESTION_REQUIRED,
  parseQuestion,
  runJudgment,
  str,
  type AgentContext,
  type AgentResult,
  type StageOpts,
} from "@/lib/agent/extractor";

const KINDS = ["estimate", "commitment", "email", "other"] as const;

export type Review = {
  warnings: { text: string; date: string | null }[];
  questions: { kind: (typeof KINDS)[number]; ref_type: string; ref_id: string; prompt: string }[];
};

export const REVIEWER_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    warnings: {
      type: "array",
      maxItems: 30,
      items: {
        type: "object",
        properties: { text: { type: "string", maxLength: 500 }, date: { type: ["string", "null"], maxLength: 40 } },
        required: ["text", "date"],
      },
    },
    questions: {
      type: "array",
      maxItems: 20,
      items: {
        type: "object",
        properties: { ...QUESTION_PROPS, kind: { enum: [...KINDS] } },
        required: QUESTION_REQUIRED,
      },
    },
  },
  required: ["warnings", "questions"],
};

function parseReview(input: unknown): Review {
  const r = obj(input, "output");
  const warnings = arr(r.warnings, "warnings", 30).map((x, i) => {
    const o = obj(x, `warnings[${i}]`);
    const date = o.date === null || o.date === undefined ? null : str(o.date, `warnings[${i}].date`, 40);
    return { text: str(o.text, `warnings[${i}].text`), date };
  });
  const questions = arr(r.questions, "questions", 20).map((x, i) => parseQuestion(x, `questions[${i}]`, KINDS) as Review["questions"][number]);
  return { warnings, questions };
}

/** Review only adds warnings and questions; it never moves blocks. */
export function runReviewer(context: AgentContext, opts: StageOpts = {}): Promise<AgentResult<Review>> {
  return runJudgment("reviewer", context, REVIEWER_SCHEMA, parseReview, undefined, opts.model);
}
