import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { SECTION_KEY_RE } from "@/lib/ops/projects";

type Ctx = { params: Promise<{ id: string; key: string }> };

export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id, key } = await params;
  if (!SECTION_KEY_RE.test(key)) return json({ error: "bad section key" }, 400);
  const r = await withHub((c) => c.retrySection(id, key), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
