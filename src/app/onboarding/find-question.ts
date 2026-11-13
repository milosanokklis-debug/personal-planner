import type { OnboardingContext } from "@/lib/onboarding/context";
import { QUESTIONS, jobQuestion, purposeQuestion, type Question } from "@/lib/onboarding/questions";

/** Resolve a question id (static, per-job or per-calendar) to its Question. */
export function findQuestion(id: string, ctx: OnboardingContext): Question | null {
  if (QUESTIONS[id]) return QUESTIONS[id];
  const job = /^jobs\.(\d+)\.(\w+)$/.exec(id);
  if (job) {
    const q = jobQuestion(Number(job[1]), job[2]);
    return q.id === id ? q : null;
  }
  const cal = /^calendars\.(\d+)\.purpose$/.exec(id);
  const c = cal ? ctx.calendars[Number(cal[1])] : undefined;
  return cal && c ? purposeQuestion(Number(cal[1]), c) : null;
}
