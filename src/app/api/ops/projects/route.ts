import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { parseLane } from "@/lib/ops/lane";
import { validateProject } from "@/lib/ops/projects";

/** The lane's projects (?lane= is required: a list never mixes lanes). */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane(new URL(req.url).searchParams.get("lane"));
  if (!lane) return json({ error: "lane must be personal, work or hub" }, 400);
  const r = await withHub((c) => c.listProjects({ lane }));
  return r.ok ? json(r.value) : hubFailureResponse(r);
}

/** A new project {lane, title, proposal, repos, idempotency_key}; the hub starts it in PLAN with its planning job. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateProject(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  const r = await withHub((c) => c.createProject(v.value), { ownerFrom: req });
  return r.ok ? json(r.value, 201) : hubFailureResponse(r);
}
