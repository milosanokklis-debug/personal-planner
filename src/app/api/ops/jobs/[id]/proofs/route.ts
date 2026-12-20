import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** The job's proofs (hub v3.77), oldest first; the job page reads it on open and when the job's activity changes. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.jobProofs(id));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
