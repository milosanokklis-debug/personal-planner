import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { validateCoding } from "@/lib/ops/coding";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateCoding(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.createJob(v.value));
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
