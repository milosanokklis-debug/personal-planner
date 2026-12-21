import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { schedulesPath, validateSchedule, type ProjectSchedule } from "@/lib/ops/project-schedules";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((_c, send) => send<ProjectSchedule[]>("GET", schedulesPath(id)));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** {cadence: daily | weekly, at_hhmm: "HH:MM" Eastern, weekday (weekly only), title, prompt}. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateSchedule(await readBody(req), false);
  if (!v.ok) return json({ error: v.error }, 400);
  const { id } = await params;
  const r = await withHub((_c, send) => send<ProjectSchedule>("POST", schedulesPath(id), v.value), { ownerFrom: req });
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
