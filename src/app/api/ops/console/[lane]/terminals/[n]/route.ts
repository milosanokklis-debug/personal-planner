import { readBody } from "@/lib/auth/origin";
import { BAD_TERMINAL, consoleCall, parseTerminal, validateTerminalName } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string; n: string }> };

/** Renames a terminal {name}. */
export async function POST(req: Request, ctx: Ctx) {
  const terminal = parseTerminal((await ctx.params).n);
  const name = validateTerminalName((await readBody(req)).name);
  return consoleCall(req, ctx, (c, lane) => c.renameTerminal(lane, terminal!, name!), {
    post: true, invalid: terminal === null ? BAD_TERMINAL : name === null ? "name must be 1 to 40 characters" : null,
  });
}
