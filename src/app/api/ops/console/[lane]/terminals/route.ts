import { readBody } from "@/lib/auth/origin";
import { consoleCall, validateTerminalName } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** The lane's open terminals (hub v3.59). */
export async function GET(req: Request, ctx: Ctx) {
  return consoleCall(req, ctx, (c, lane) => c.consoleTerminals(lane));
}

/** Opens a terminal {name?}; the hub refuses a 4th (409 terminal_cap). */
export async function POST(req: Request, ctx: Ctx) {
  const { name } = await readBody(req);
  const valid = name === undefined ? undefined : validateTerminalName(name);
  return consoleCall(req, ctx, (c, lane) => c.openTerminal(lane, valid ? { name: valid } : {}), {
    post: true, status: 201, invalid: valid === null ? "name must be 1 to 40 characters" : null,
  });
}
