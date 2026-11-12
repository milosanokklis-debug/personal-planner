import type { Metadata } from "next";

import { AssistantChat } from "@/components/assistant/assistant-chat";
import { PageHeader } from "@/components/shell/page-header";
import { loadHistory } from "@/lib/agent/assistant";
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

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const history = loadHistory(db, user.id);
  const questions = listQuestions(db, user.id, "open").map((q) => ({
    id: q.id,
    prompt: q.prompt,
    options: parseOptions((q as unknown as { options?: unknown }).options),
  }));
  return (
    <>
      <PageHeader title="Assistant" />
      <AssistantChat history={history} questions={questions} />
    </>
  );
}
