import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { runPlanWeek } from "@/lib/ops/plan";

/** "Plan my week". Body { dryRun?: boolean }: dryRun returns the blocks and writes nothing. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const r = await runPlanWeek(getDb(), user, { dryRun: body.dryRun === true });
  if (r.status === "busy") return json({ error: "plan_running" }, 409);
  if (r.status === "hub") return hubFailureResponse(r.failure);
  if (r.status === "error") return json({ error: r.error }, 502);
  return json(r);
}
