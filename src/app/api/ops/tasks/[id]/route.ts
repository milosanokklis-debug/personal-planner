import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { validateTaskPatch } from "@/lib/ops/tasks";

type Ctx = { params: Promise<{ id: string }> };

/** Mark done (status) or change the estimate (estimate_min). */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const v = validateTaskPatch(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.patchTask(id, v.value));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
