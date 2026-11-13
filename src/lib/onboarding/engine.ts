import type { OnboardingContext } from "./context";
import { DAYS, QUESTIONS, type Question } from "./questions";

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
function path(a: Answers, ctx: OnboardingContext): Question[] {
  const out: Question[] = [];
  for (const q of sequence()) {
    out.push(q);
    if (!isAnswered(q, a)) break;
  }
  return out;
}

export function nextQuestion(answers: Answers, ctx: OnboardingContext): Question | null {
  const p = path(answers, ctx);
  const last = p[p.length - 1];
  return last && !isAnswered(last, answers) ? last : null;
}

export function prevQuestion(answers: Answers, ctx: OnboardingContext, currentId: string): Question | null {
  const p = path(answers, ctx);
  const i = p.findIndex((q) => q.id === currentId);
  return i > 0 ? p[i - 1] : null;
}

function stepOf(id: string): string {
  return id.split(".")[0];
}

/** Share of top-level steps completed, 0..1; never decreases as answers are added. */
export function progress(answers: Answers, ctx: OnboardingContext): number {
  const next = nextQuestion(answers, ctx);
  return next ? STEPS.indexOf(stepOf(next.id)) / STEPS.length : 1;
}

export function prefill(question: Question, answers: Answers, _ctx?: OnboardingContext): { value: unknown; guessed: boolean } | null {
  const stored = get(answers, question.id);
  return stored !== undefined ? { value: stored, guessed: false } : null;
}

export function validate(question: Question, value: unknown): string | null {
  switch (question.kind) {
    case "time":
      if (value === "dont_care" && question.allowDontCare) return null;
      return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? null : "Enter a time as HH:MM";
    case "minutes":
      return typeof value === "number" && Number.isInteger(value) && value >= 0 ? null : "Enter a whole number of minutes";
    case "multi-day":
      return Array.isArray(value) && value.length > 0 && value.every((d) => DAYS.includes(d)) ? null : "Pick at least one day";
    case "choice":
      return question.options?.some((o) => o.value === value) ? null : "Pick one of the options";
    case "text":
      return typeof value === "string" && value.trim() ? null : "Enter a value";
    case "confirm":
      return typeof value === "boolean" ? null : "Answer yes or no";
    case "list":
    case "calendars":
      return Array.isArray(value) ? null : "Invalid list";
    default:
      return null;
  }
}
