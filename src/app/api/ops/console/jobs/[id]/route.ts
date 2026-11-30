import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { jobView } from "@/lib/ops/work-mode-board";

type Ctx = { params: Promise<{ id: string }> };

/** One job for Work Mode's job view (state, progress, flags, questions, allowed actions). */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub(async (c) => jobView(await c.getJob(id)));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
