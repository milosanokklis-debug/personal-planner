import { consoleCall } from "@/lib/ops/console";
import { buildBoard } from "@/lib/ops/work-mode-board";

type Ctx = { params: Promise<{ lane: string }> };

/** The sidebar: the lane's repos and their jobs, never the other lane's. */
export async function GET(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, async (c, lane) => buildBoard(await c.listJobs(), lane));
}
