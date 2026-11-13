import type { OnboardingContext } from "./context";
import type { Question } from "./questions";

type Answers = Record<string, unknown>;

export function nextQuestion(_answers: Answers, _ctx: OnboardingContext): Question | null {
  return null;
}

export function prevQuestion(_answers: Answers, _ctx: OnboardingContext, _currentId: string): Question | null {
  return null;
}

export function progress(_answers: Answers, _ctx: OnboardingContext): number {
  return 0;
}

export function prefill(
  _question: Question,
  _answers: Answers,
  _ctx: OnboardingContext,
): { value: unknown; guessed: boolean } | null {
  return null;
}

export function validate(_question: Question, _value: unknown): string | null {
  return null;
}
