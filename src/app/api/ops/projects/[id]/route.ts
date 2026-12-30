import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { clearKanban } from "@/lib/ops/kanban";
import { parseProjectPatch } from "@/lib/ops/limits";
import { ownerWrite } from "@/lib/ops/owner-write";
import { parseProjectLabel } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.getProject(id));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** {goal?, limits?}: the owner's own change (hub v3.108). Else {label: string | null}; only a person labels a project (hub v3.87). */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const { id } = await params;
  if ("goal" in body || "limits" in body) {
    const patch = parseProjectPatch(body);
    if (!patch) return json({ error: "goal or limits are not valid" }, 400);
    const res = await ownerWrite(req, (c) => c.patchProject(id, patch));
    clearKanban(); // the goal is on the board, its chat and the overview
    return res;
  }
  const label = parseProjectLabel(body.label);
  if (!label.ok) return json({ error: label.error }, 400);
  const r = await withHub((c) => c.setProjectLabel(id, label.value), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
