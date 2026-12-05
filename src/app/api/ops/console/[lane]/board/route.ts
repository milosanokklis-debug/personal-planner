import { consoleCall } from "@/lib/ops/console";
import { gatedJobs } from "@/lib/ops/jobs-gate";
import { fetchLaneBoard } from "@/lib/ops/work-mode-board";

type Ctx = { params: Promise<{ lane: string }> };

/** The sidebar: the lane's projects, repos and jobs, never the other lane's. */
export async function GET(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, (c, lane) => fetchLaneBoard(c, lane, () => gatedJobs(c)));
}
