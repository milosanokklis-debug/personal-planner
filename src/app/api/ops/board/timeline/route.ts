import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { hubFailureResponse } from "@/lib/ops/hub";
import { parseLane } from "@/lib/ops/lane";
import { OLD_HUB_TIMELINE_TEXT, loadEnded } from "@/lib/ops/work-mode-timeline";

const MAX_PROJECT = 200;

export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const q = new URL(req.url).searchParams;
  const lane = parseLane(q.get("lane"));
  const project = q.get("project");
  if (!lane) return json({ error: "bad_lane" }, 400);
  if (!project || project.length > MAX_PROJECT) return json({ error: "bad_project" }, 400);
  const r = await loadEnded(lane, project, q.get("routine") === "1");
  if (r.ok) return json(r.value);
  if (r.reason === "hub_error" && (r.status === 404 || r.status === 422)) return json({ error: OLD_HUB_TIMELINE_TEXT }, r.status);
  return hubFailureResponse(r);
}
