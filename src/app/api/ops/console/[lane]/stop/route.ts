import { BAD_TERMINAL, consoleCall, hubTerminal, terminalOf } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** Stop: drops the terminal's waiting work and asks the device to end its running turn. */
export async function POST(req: Request, ctx: Ctx) {
  const terminal = terminalOf(req);
  return consoleCall(req, ctx, (c, lane) => c.stopConsole(lane, hubTerminal(terminal ?? 1)), { post: true, invalid: terminal === null ? BAD_TERMINAL : null });
}
