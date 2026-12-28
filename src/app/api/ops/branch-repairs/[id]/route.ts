import { json, readBody } from "@/lib/auth/origin";
import { decideBranchRepair, decisionBody, readBranchRepair } from "@/lib/ops/branch-repairs";
import { hubFailureResponse } from "@/lib/ops/hub";
import { ownerCheck } from "@/lib/ops/owner-check";

type Ctx = { params: Promise<{ id: string }> };

/** Body {tip, target} moves the job's branch back and {ref, tip, commit} deletes that ref, only when these are still the request's; {decline: true} ends it. */
export async function POST(req: Request, { params }: Ctx) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const decision = decisionBody(await readBody(req));
  if (!decision) return json({ error: "exactly tip and target, or ref, tip and commit, or decline, are required" }, 400);
  const r = await decideBranchRepair((await params).id, decision, req);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** The state of one repair or deletion. */
export async function GET(req: Request, { params }: Ctx) {
  const denied = await ownerCheck(req);
  if (denied) return denied;
  const r = await readBranchRepair((await params).id);
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
