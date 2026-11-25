import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { validateProgress } from "@/lib/ops/inbox";

/** Body {task_id, answer: done|partly|not_started, minutes_left? (partly only)} -> POST /v1/tasks/:id/progress. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateProgress(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.taskProgress(v.taskId, v.input));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
