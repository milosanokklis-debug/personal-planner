import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { validateDecision } from "@/lib/ops/coding";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { jobView } from "@/lib/ops/work-mode-board";

type Ctx = { params: Promise<{ id: string }> };

/** Lets a PLAN job merge (optional note); the listener merges it once CI is green. Answers with the job view. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateDecision(await readBody(req), false);
  if (!v.ok) return json({ error: v.error }, 400);
  const { id } = await params;
  const r = await withHub(async (c) => jobView(await c.allowMerge(id, v.value)));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
