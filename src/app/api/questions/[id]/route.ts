import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { readCappedBody } from "@/lib/planner/body";
import { ANSWER_CLASS } from "@/lib/triage/actions";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { scheduleReplan } from "@/lib/triage/replan";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const db = getDb();
  const q = db.prepare("SELECT * FROM questions WHERE id=? AND user_id=?").get(id, user.id) as
    | { status: string; kind: string; ref_type: string; ref_id: string; affected_dates: string | null }
    | undefined;
  if (!q) return json({ error: "not found" }, 404);
  const body = await readCappedBody(req);
  if (body instanceof Response) return body;
  const answer = body.answer;
  if (typeof answer !== "string" || !Object.hasOwn(ANSWER_CLASS, answer)) return json({ error: "invalid answer" }, 400);
  const text = body.text;
  if (text !== undefined && (typeof text !== "string" || text.length > 500)) return json({ error: "invalid text" }, 400);
  const question = applyQuestionAnswer(db, user.id, q, id, answer as keyof typeof ANSWER_CLASS, text);
  if (!question) return json({ error: "already answered" }, 409);
  let days: string[] = [];
  try {
    const d: unknown = JSON.parse(q.affected_dates ?? "[]");
    if (Array.isArray(d)) days = d.filter((x): x is string => typeof x === "string");
  } catch {
    /* no dates */
  }
  scheduleReplan(user, days);
  return json({ question, replanning: days.length > 0 }, days.length ? 202 : 200);
}
