import { consoleCall } from "@/lib/ops/console";
import { fetchLaneBoard } from "@/lib/ops/work-mode-board";
import { pageLabelFilter } from "@/lib/ops/work-mode-page";

type Ctx = { params: Promise<{ lane: string }> };

/** The sidebar: the lane's projects (under the label filter), repos and jobs, never the other lane's. */
export async function GET(req: Request, ctx: Ctx) {
  const labels = await pageLabelFilter();
  return consoleCall(req, ctx, (c, lane) => fetchLaneBoard(c, lane, labels));
}
