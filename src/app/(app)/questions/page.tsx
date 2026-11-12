import type { Metadata } from "next";

import { QuestionStack } from "@/components/questions/question-stack";
import { PageHeader } from "@/components/shell/page-header";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listQuestions } from "@/lib/triage/questions";

export const metadata: Metadata = { title: "Questions" };
export const dynamic = "force-dynamic";

export default async function Page() {
  const user = await requireUser();
  const questions = listQuestions(getDb(), user.id, "open").map(({ id, kind, prompt, ref_type, ref_id }) => ({ id, kind, prompt, ref_type, ref_id }));
  return (
    <>
      <PageHeader title="Questions" />
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-8">
        <QuestionStack questions={questions} />
      </div>
    </>
  );
}
