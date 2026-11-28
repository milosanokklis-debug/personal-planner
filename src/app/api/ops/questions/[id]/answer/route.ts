import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { validateAnswer } from "@/lib/ops/jobs";
import { resetWorkModeCache } from "@/lib/ops/work-mode";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const v = validateAnswer(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.answerQuestion(id, v.value));
  if (!r.ok) return hubFailureResponse(r);
  // Work mode caches the hub for 30 s; drop it so the answered question does not come back on refresh.
  resetWorkModeCache();
  return json(r.value);
}
