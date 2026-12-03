import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseDrive } from "@/lib/ops/coding";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { jobView } from "@/lib/ops/work-mode-board";

type Ctx = { params: Promise<{ id: string }> };

/** Sets a job's drive (plan or auto) before approval; answers with the job view. */
export async function POST(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const drive = parseDrive((await readBody(req)).drive);
  if (!drive) return json({ error: "drive must be plan or auto" }, 400);
  const { id } = await params;
  const r = await withHub(async (c) => jobView(await c.setDrive(id, drive)), { ownerFrom: req });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
