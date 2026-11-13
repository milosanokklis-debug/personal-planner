import type { OnboardingContext } from "@/lib/onboarding/context";
import { JOB_FIELDS, QUESTIONS, jobQuestion, purposeQuestion, type Question } from "@/lib/onboarding/questions";

/** Resolve a question id (static, per-job or per-calendar) to its Question. */
export function findQuestion(id: string, ctx: OnboardingContext): Question | null {
  if (Object.hasOwn(QUESTIONS, id)) return QUESTIONS[id];
  const job = /^jobs\.(\d+)\.(\w+)$/.exec(id);
  if (job) {
    return Object.hasOwn(JOB_FIELDS, job[2]) ? jobQuestion(Number(job[1]), job[2]) : null;
  }
  const cal = /^calendars\.(\d+)\.purpose$/.exec(id);
  const c = cal ? ctx.calendars[Number(cal[1])] : undefined;
  return cal && c ? purposeQuestion(Number(cal[1]), c) : null;
}
