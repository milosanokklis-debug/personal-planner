import { json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { summarizeStatus } from "@/lib/ops/concierge-status";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";
import { gatedJobs } from "@/lib/ops/jobs-gate";
import { LANES } from "@/lib/ops/labels";
import { parseLane, type Lane } from "@/lib/ops/lane";
import { fetchLaneUsage, type LaneUsage } from "@/lib/ops/work-mode-usage";

/** The Concierge's cross-lane read: ?lanes=work,hub (all when absent) and ?costs=1. Reads only, never a job write. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const q = new URL(req.url).searchParams;
  const raw = q.get("lanes");
  const lanes = raw ? raw.split(",").map(parseLane) : LANES;
  if (!lanes.length || lanes.some((l) => l === null)) return json({ error: "lanes must be work, personal or hub" }, 400);
  const picked = [...new Set(lanes as Lane[])];
  const costs = q.get("costs") === "1";
  const r = await withHub(async (c) => {
    const now = Date.now();
    const [jobs, usage] = await Promise.all([
      gatedJobs(c),
      costs ? Promise.all(picked.map(async (l) => [l, await fetchLaneUsage(c, l, now)] as const)).then((e) => Object.fromEntries(e) as Partial<Record<Lane, LaneUsage>>) : null,
    ]);
    return summarizeStatus(jobs, usage, picked);
  });
  return r.ok ? json(r.value) : hubFailureResponse(r);
}
