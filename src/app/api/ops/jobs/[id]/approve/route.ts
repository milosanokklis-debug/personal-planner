import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { validateDecision } from "@/lib/ops/coding";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const v = validateDecision(await readBody(req), false);
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.approveJob(id, v.value as string), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
