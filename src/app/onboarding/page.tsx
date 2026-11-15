import { redirect } from "next/navigation";
import { Wizard } from "@/components/onboarding/wizard";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { loadOnboardingContext } from "@/lib/onboarding/context";
import { nextQuestion, prefill, prevQuestion, progress } from "@/lib/onboarding/engine";
import { QUESTIONS } from "@/lib/onboarding/questions";
import { getOnboardingState, getUserProfile } from "@/lib/profile";
import { answer, back, finish, skip, skipAll } from "./actions";
import { findQuestion } from "./find-question";
import { buildSummary } from "./summary";

export const metadata = { title: "Set up your planner" };
export const dynamic = "force-dynamic";

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireUser();
  const db = getDb();
  const { status, currentStep } = getOnboardingState(db, user.id);
  if ((status === "completed" || status === "skipped") && !("redo" in (await searchParams))) redirect("/calendar");
  const ctx = loadOnboardingContext(db, user.id);
  const answers = (getUserProfile(db, user.id) ?? {}) as Record<string, unknown>;
  const next = nextQuestion(answers);
  let question = next ?? QUESTIONS.review;
  // Resume at the stored step only if it is still on the question path.
  if (currentStep && currentStep !== question.id) {
    const stored = findQuestion(currentStep);
    if (stored && (prevQuestion(answers, currentStep) || nextQuestion({})?.id === currentStep)) question = stored;
  }
  const summary = question.kind === "review" ? buildSummary(answers, { calendarNames: Object.fromEntries(ctx.calendars.map((c) => [c.id, c.name ?? "Untitled calendar"])) }) : undefined;
  return (
    <Wizard
      key={question.id}
      question={question}
      prefill={prefill(question, answers)}
      progress={progress(answers)}
      canBack={prevQuestion(answers, question.id) !== null}
      summary={summary}
      actions={{ answer, back, skip, skipAll, finish }}
    />
  );
}
