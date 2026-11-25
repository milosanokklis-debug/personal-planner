import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { hubFailureResponse } from "@/lib/ops/hub";
import { decide } from "@/lib/ops/proposals";

type Ctx = { params: Promise<{ id: string }> };

/** Body {decision: "approve" | "reject"}. An approved add proposal is put on the Planner calendar. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const { decision } = await readBody(req);
  if (decision !== "approve" && decision !== "reject") return json({ error: "decision must be approve or reject" }, 400);
  const r = await decide(getDb(), user.id, id, decision);
  if (r.status === "hub") return hubFailureResponse(r.failure);
  if (r.status === "apply_failed") return json({ ...r.proposal, applied: "pending", error: r.error }, 502);
  return json({ ...r.proposal, applied: r.applied });
}
