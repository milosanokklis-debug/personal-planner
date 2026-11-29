import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { loadJobs } from "@/lib/ops/jobs";

// No POST: jobs are made as v3 drafts through /api/ops/coding (a v1 job here was never claimed). Next answers 405.
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadJobs();
  return r.ok ? json({ jobs: r.value }) : hubFailureResponse(r);
}
