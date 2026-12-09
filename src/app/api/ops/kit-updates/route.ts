import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { latestKitUpdates } from "@/lib/ops/kit-updates";
import { hubFailureResponse } from "@/lib/ops/hub";
import { parseLane } from "@/lib/ops/lane";

/** The last kit update per device of a lane, for the work-mode badge. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane(new URL(req.url).searchParams.get("lane"));
  if (!lane) return json({ error: "lane must be personal, work or hub" }, 400);
  const r = await latestKitUpdates(lane);
  return r.ok ? json({ updates: r.value }) : hubFailureResponse(r);
}
