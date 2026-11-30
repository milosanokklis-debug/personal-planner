import { consoleCall } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** New conversation: the next turn starts a fresh Claude Code session. */
export async function POST(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, (c, lane) => c.resetConsole(lane), { post: true });
}
