import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** Draft to qualifying: hands the job to the Qualifier. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((c) => c.submitJob(id), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
