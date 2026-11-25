import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { loadJobs, validateJob } from "@/lib/ops/jobs";

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = await loadJobs();
  return r.ok ? json({ jobs: r.value }) : hubFailureResponse(r);
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateJob(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.createJob(v.value));
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
