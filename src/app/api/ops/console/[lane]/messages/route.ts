import { readBody } from "@/lib/auth/origin";
import { consoleCall, validateConsoleText } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** An owner message; it waits for the lane's next console turn. */
export async function POST(req: Request, ctx: Ctx) {
  const text = validateConsoleText((await readBody(req)).text);
  return consoleCall(req, ctx, (c, lane) => c.postConsoleMessage(lane, text!), {
    post: true,
    status: 201,
    invalid: text === null ? "text must be 1 to 20000 characters" : null,
  });
}
