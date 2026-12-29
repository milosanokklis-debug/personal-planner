import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { parseLane } from "@/lib/ops/lane";
import { loadLanePmLog, logCursor, pmFailureResponse } from "@/lib/ops/pm-chat";

/** The PM logs of one lane's boards together (`?lane=`), paged as a board's log. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane(new URL(req.url).searchParams.get("lane"));
  const cursor = logCursor(req);
  if (!lane || !cursor) return json({ error: lane ? "bad_cursor" : "bad_lane" }, 400);
  const r = await loadLanePmLog(lane, cursor);
  return r.ok ? json(r.value) : pmFailureResponse(r);
}
