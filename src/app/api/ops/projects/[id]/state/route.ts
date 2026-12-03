import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { parseOwnerState } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

/** {state: active | paused | archived}. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const state = parseOwnerState((await readBody(req)).state);
  if (!state) return json({ error: "state must be active, paused or archived" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.setProjectState(id, state), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
