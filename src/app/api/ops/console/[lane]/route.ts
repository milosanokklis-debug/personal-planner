import { consoleCall, loadConsoleSnapshot, parseAfter } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** The lane console and its messages: ?after=<seq> reads forward (polling), else the latest ones. */
export async function GET(req: Request, ctx: Ctx) {
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  return consoleCall(req, ctx, (c, lane, userId) => loadConsoleSnapshot(c, lane, userId, after.ok ? after.value : null), {
    invalid: after.ok ? null : "after must be a non-negative integer",
  });
}
