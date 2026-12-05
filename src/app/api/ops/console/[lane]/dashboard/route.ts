import { consoleCall } from "@/lib/ops/console";
import { gatedJobs } from "@/lib/ops/jobs-gate";
import { buildDashboard } from "@/lib/ops/work-mode-dashboard";

type Ctx = { params: Promise<{ lane: string }> };

/** The Work Mode home's numbers: the lane's statistics, active repos and the jobs that need the owner. */
export async function GET(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, async (c, lane) => buildDashboard(await gatedJobs(c), lane, Date.now()));
}
