import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listQuestions } from "@/lib/triage/questions";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const questions = listQuestions(getDb(), user.id, "open");
  return json({ questions, count: questions.length });
}
