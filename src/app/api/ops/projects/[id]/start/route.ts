import { isDeepStrictEqual } from "node:util";
import { HubError } from "@ops-hub/client";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { clearKanban } from "@/lib/ops/kanban";
import { ownerWrite } from "@/lib/ops/owner-write";
import { planOf, reviewOf } from "@/lib/ops/plan-approval";

/** As JSON, in which `review` came: a field an older hub leaves out is left out there too. */
const wasShown = (review: unknown, now: object) => isDeepStrictEqual(review, JSON.parse(JSON.stringify(now)));

type Ctx = { params: Promise<{ id: string }> };

/**
 * Hub v3.30: the owner starts a planning project; the hub closes its plan job as done in the same write. A managed
 * project's start also approves its limits (v3.108), so it needs `{review}`: what the owner saw. A plan that is no
 * longer that one is not started.
 */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { review } = await readBody(req);
  const { id } = await params;
  const res = await ownerWrite(req, async (c) => {
    const plan = planOf(await c.getProject(id));
    if (plan && !wasShown(review, reviewOf(plan))) throw new HubError(409, "plan_changed", "the plan is not the one that was reviewed");
    return c.setProjectState(id, "active");
  });
  clearKanban();
  return res;
}
