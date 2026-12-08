import { BAD_TERMINAL, consoleCall, loadConsoleSnapshot, parseAfter, terminalOf } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** A terminal of the lane console (?terminal=, 1 when absent) and its messages: ?after=<seq> reads forward (polling), else the latest ones. */
export async function GET(req: Request, ctx: Ctx) {
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  const terminal = terminalOf(req);
  return consoleCall(req, ctx, (c, lane, userId) => loadConsoleSnapshot(c, lane, userId, after.ok ? after.value : null, terminal ?? 1), {
    invalid: !after.ok ? "after must be a non-negative integer" : terminal === null ? BAD_TERMINAL : null,
  });
}
