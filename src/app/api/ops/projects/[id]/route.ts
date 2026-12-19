import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { parseProjectLabel } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.getProject(id));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** {label: string | null}; only a person labels a project (hub v3.76). */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const label = parseProjectLabel((await readBody(req)).label);
  if (!label.ok) return json({ error: label.error }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.setProjectLabel(id, label.value), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
