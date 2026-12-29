import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { clearKanban } from "@/lib/ops/kanban";
import { isPriority, PRIORITY_ERROR } from "@/lib/ops/priority";

type Ctx = { params: Promise<{ id: string }> };

/** Sets a job's priority (0 to 3) as the owner. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { priority } = await readBody(req);
  if (!isPriority(priority)) return json({ error: PRIORITY_ERROR }, 400);
  const { id } = await params;
  const r = await withHub(async (c) => {
    const job = await c.setJobPriority(id, priority);
    return { id: job.id, priority: job.priority };
  }, { ownerFrom: req });
  // After a refusal or a timeout too: the job on the board is then not what the hub has.
  clearKanban();
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
