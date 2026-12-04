import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseDrive } from "@/lib/ops/coding";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ id: string }> };

/** {drive: plan | auto}; only a person changes a project's drive (hub v3.27). */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const drive = parseDrive((await readBody(req)).drive);
  if (!drive) return json({ error: "drive must be plan or auto" }, 400);
  const { id } = await params;
  const r = await withHub((c) => c.setProjectDrive(id, drive), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
