import { QUESTIONS, type Question } from "@/lib/onboarding/questions";

/** Resolve a question id to its Question. */
export function findQuestion(id: string): Question | null {
  return Object.hasOwn(QUESTIONS, id) ? QUESTIONS[id] : null;
}
