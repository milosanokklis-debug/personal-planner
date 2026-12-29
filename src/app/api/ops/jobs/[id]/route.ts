import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadJob, loadJobWithEta } from "@/lib/ops/jobs";

type Ctx = { params: Promise<{ id: string }> };

/** `?eta=1` adds the job's ETA, which also reads the job list. */
export async function GET(req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await (new URL(req.url).searchParams.has("eta") ? loadJobWithEta(id) : loadJob(id));
  return r.ok ? json({ job: r.value }) : hubFailureResponse(r);
}
