import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { validateProjectJob } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string }> };

/** A job the owner starts in the project {title, prompt, repo?, idempotency_key}: not counted toward the usage cap. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateProjectJob(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.createProjectJob(id, v.value), { ownerFrom: req });
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
