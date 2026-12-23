import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { loadChecks } from "@/lib/ops/checks";
import { hubFailureResponse } from "@/lib/ops/hub";
import { parseLane } from "@/lib/ops/lane";

/** A lane's Taskmaster checks and owner to-dos for the Finished jobs page; 404 from an older hub. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane(new URL(req.url).searchParams.get("lane"));
  if (!lane) return json({ error: "lane must be personal, work or hub" }, 400);
  const r = await loadChecks(lane);
  if (!r.ok) return hubFailureResponse(r);
  return r.value === "hidden" ? json({ error: "not_found" }, 404) : json(r.value);
}
