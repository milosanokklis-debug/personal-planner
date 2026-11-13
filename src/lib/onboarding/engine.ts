import type { OnboardingContext } from "./context";
import { QUESTIONS, type Question } from "./questions";

type Answers = Record<string, unknown>;

const STEPS = ["calendars", "goals", "review"];

function get(answers: unknown, id: string): unknown {
  return id.split(".").reduce<unknown>((cur, k) => (cur && typeof cur === "object" ? (cur as Record<string, unknown>)[k] : undefined), answers);
}

function isAnswered(q: Question, a: Answers): boolean {
  const v = get(a, q.id);
  if (q.id === "review") return v === true;
  if (q.id === "calendars") return Array.isArray(v);
  return v !== undefined;
}

function* sequence(): Generator<Question> {
  yield* [QUESTIONS.calendars, QUESTIONS.goals, QUESTIONS.review];
}

/** Ordered applicable questions, ending at the first unanswered one (later branches depend on it). */
function path(a: Answers): Question[] {
  const out: Question[] = [];
  for (const q of sequence()) {
    out.push(q);
    if (!isAnswered(q, a)) break;
  }
  return out;
}

/** `_ctx` is accepted for callers that still pass it; the question path no longer depends on it. */
export function nextQuestion(answers: Answers, _ctx?: OnboardingContext): Question | null {
  const p = path(answers);
  const last = p[p.length - 1];
  return last && !isAnswered(last, answers) ? last : null;
}

export function prevQuestion(answers: Answers, currentId: string): Question | null {
  const p = path(answers);
  const i = p.findIndex((q) => q.id === currentId);
  return i > 0 ? p[i - 1] : null;
}

function stepOf(id: string): string {
  return id.split(".")[0];
}

/** Share of top-level steps completed, 0..1; never decreases as answers are added. */
export function progress(answers: Answers): number {
  const next = nextQuestion(answers);
  return next ? STEPS.indexOf(stepOf(next.id)) / STEPS.length : 1;
}

export function prefill(question: Question, answers: Answers): { value: unknown } | null {
  const stored = get(answers, question.id);
  return stored !== undefined ? { value: stored } : null;
}

export function validate(question: Question, value: unknown): string | null {
  switch (question.kind) {
    case "list":
    case "calendars":
      return Array.isArray(value) ? null : "Invalid list";
    default:
      return null;
  }
}
