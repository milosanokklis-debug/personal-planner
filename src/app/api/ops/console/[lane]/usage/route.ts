import { consoleCall } from "@/lib/ops/console";
import { fetchLaneUsage } from "@/lib/ops/work-mode-usage";

type Ctx = { params: Promise<{ lane: string }> };

/** The Work Mode usage panels' data for one lane: usage windows per PC, token use, agents and PRs (hub v3.18). */
export async function GET(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, (c, lane) => fetchLaneUsage(c, lane, Date.now()));
}
