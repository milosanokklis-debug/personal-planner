import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** Hub v3.60: the owner approves a work-lane job's infra cost over the cap (never Grafana over the free plan). */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const r = await withHub((_c, send) => send("POST", `/jobs/${encodeURIComponent(id)}/infra-approve`, {}), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
