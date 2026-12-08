import { BAD_TERMINAL, consoleCall, hubTerminal, terminalOf } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** New conversation: the terminal's next turn starts a fresh Claude Code session. */
export async function POST(req: Request, ctx: Ctx) {
  const terminal = terminalOf(req);
  return consoleCall(req, ctx, (c, lane) => c.resetConsole(lane, hubTerminal(terminal ?? 1)), { post: true, invalid: terminal === null ? BAD_TERMINAL : null });
}
