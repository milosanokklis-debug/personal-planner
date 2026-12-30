import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { cached, notFound } from "@/lib/ops/kanban";
import { LANES } from "@/lib/ops/labels";

type Ctx = { params: Promise<{ lane: string }> };

/** The lane's waiting jobs in the order the lane works them (hub v3.122). Budget: the open view asks every 5 min, about 100 hub reads in 8 visible hours. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const asked = (await params).lane;
  const lane = LANES.find((l) => l === asked);
  if (!lane) return json({ error: "not_found" }, 404);
  const r = await cached(`queue:${lane}`, (c) => c.getLaneQueue(lane)).value;
  if (r.ok) return json(r.value);
  return notFound(r) ? json({ error: "old_hub" }, 503) : hubFailureResponse(r);
}
