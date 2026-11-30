import { consoleCall } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** Stop: drops the waiting work and asks the device to end a running turn. */
export async function POST(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, (c, lane) => c.stopConsole(lane), { post: true });
}
