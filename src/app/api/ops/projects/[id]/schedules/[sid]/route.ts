import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { schedulesPath, validateSchedule, type ProjectSchedule } from "@/lib/ops/project-schedules";

type Ctx = { params: Promise<{ id: string; sid: string }> };

/** Changes the fields given; the hub refuses a stopped schedule (409). */
export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateSchedule(await readBody(req), true);
  if (!v.ok) return json({ error: v.error }, 400);
  const { id, sid } = await params;
  const r = await withHub((_c, send) => send<ProjectSchedule>("PATCH", schedulesPath(id, sid), v.value), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** Stops the schedule; it stays listed with ended_at. */
export async function DELETE(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id, sid } = await params;
  const r = await withHub((_c, send) => send<ProjectSchedule>("DELETE", schedulesPath(id, sid)), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
