import { consoleCall, parseAfter, type ConsoleSnapshot } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** The lane console and its messages: ?after=<seq> reads forward (polling), else the latest ones. */
export async function GET(req: Request, ctx: Ctx) {
  const after = parseAfter(new URL(req.url).searchParams.get("after"));
  return consoleCall(
    req,
    ctx,
    async (c, lane): Promise<ConsoleSnapshot> => {
      const seq = after.ok ? after.value : null;
      const [console, messages] = await Promise.all([c.getConsole(lane), c.consoleMessages(lane, seq === null ? undefined : { after: seq })]);
      return { console, messages };
    },
    { invalid: after.ok ? null : "after must be a non-negative integer" },
  );
}
