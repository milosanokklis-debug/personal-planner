import type { OnboardingContext } from "@/lib/onboarding/context";
import { QUESTIONS, type Question } from "@/lib/onboarding/questions";

/** Resolve a question id to its Question. */
export function findQuestion(id: string, _ctx?: OnboardingContext): Question | null {
  return Object.hasOwn(QUESTIONS, id) ? QUESTIONS[id] : null;
}
