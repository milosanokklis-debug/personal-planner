import type { Metadata } from "next";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { QuestionStack } from "@/components/questions/question-stack";
import { PageBody } from "@/components/shell/page-body";
import { PageHeader } from "@/components/shell/page-header";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { assistantEnabled, backend, cliAsks, getModel, loadHistory, monthSpend } from "@/lib/agent/assistant";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listQuestions } from "@/lib/triage/questions";

export const metadata: Metadata = { title: "Assistant" };
export const dynamic = "force-dynamic";

function parseOptions(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === "string");
  if (typeof raw !== "string") return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** 7-day window starting now; kept out of the component so render stays pure. */
function planWindow() {
  const now = Date.now();
  return { from: new Date(now).toISOString(), to: new Date(now + 7 * 86_400_000).toISOString() };
}

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const questions = listQuestions(db, user.id, "open").map((q) => ({
    id: q.id,
    prompt: q.prompt,
    options: parseOptions((q as unknown as { options?: unknown }).options),
  }));
  if (!assistantEnabled()) {
    return (
      <>
        <PageHeader title="Assistant" />
        <PageBody className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Assistant chat is off</CardTitle>
              <CardDescription>Assistant chat is off — the server has no ANTHROPIC_API_KEY. Scheduled planning still works.</CardDescription>
            </CardHeader>
          </Card>
          <QuestionStack
            questions={listQuestions(db, user.id, "open").map((q) => ({ id: q.id, kind: q.kind, prompt: q.prompt, ref_type: q.ref_type, ref_id: q.ref_id }))}
          />
        </PageBody>
      </>
    );
  }
  const history = loadHistory(db, user.id);
  const info = { backend: backend(), cliAsks: cliAsks(db, user.id), monthSpendUsd: monthSpend(db, user.id), model: getModel(db, user.id) };
  const { from, to } = planWindow();
  const plan = db
    .prepare(
      `SELECT id, title, "start", "end", status FROM planned_sessions WHERE user_id=? AND "end">=? AND "start"<=? AND status IN ('planned','moved') AND COALESCE(source,'')<>'user' AND locked=0 ORDER BY "start"`,
    )
    .all(user.id, from, to) as { id: string; title: string; start: string; end: string; status: string }[];
  return (
    <>
      <PageHeader title="Assistant" />
      <AssistantChat history={history} questions={questions} info={info} plan={plan} />
    </>
  );
}
