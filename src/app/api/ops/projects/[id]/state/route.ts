import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { clearKanban } from "@/lib/ops/kanban";
import { ownerWrite } from "@/lib/ops/owner-write";
import { parseOwnerState } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

/** {state: active | paused | archived}. A refusal comes with the hub's reason. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const state = parseOwnerState((await readBody(req)).state);
  if (!state) return json({ error: "state must be active, paused or archived" }, 400);
  const { id } = await params;
  const res = await ownerWrite(req, (c) => c.setProjectState(id, state));
  // An archived project leaves the board list; after a failure too, as the hub may have changed it.
  clearKanban();
  return res;
}
