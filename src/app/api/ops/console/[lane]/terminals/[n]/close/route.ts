import { BAD_TERMINAL, consoleCall, parseTerminal } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string; n: string }> };

/** Closes a terminal: the hub archives its session and refuses terminal 1 (422) or a running turn (409 turn_running). */
export async function POST(req: Request, ctx: Ctx) {
  const terminal = parseTerminal((await ctx.params).n);
  return consoleCall(req, ctx, (c, lane) => c.closeTerminal(lane, terminal!), { post: true, invalid: terminal === null ? BAD_TERMINAL : null });
}
