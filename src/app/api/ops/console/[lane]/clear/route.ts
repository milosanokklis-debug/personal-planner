import { json, readBody } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { BAD_TERMINAL, consoleAuth, saveClear, terminalOf } from "@/lib/ops/console";

type Ctx = { params: Promise<{ lane: string }> };

/** Clear {seq}: this user's view of the terminal starts after seq. Nothing reaches the hub. */
export async function POST(req: Request, ctx: Ctx) {
  const who = await consoleAuth(req, ctx, true);
  if (who instanceof Response) return who;
  const terminal = terminalOf(req);
  const { seq } = await readBody(req);
  if (terminal === null) return json({ error: BAD_TERMINAL }, 400);
  if (!Number.isSafeInteger(seq) || (seq as number) < 0) return json({ error: "seq must be a non-negative integer" }, 400);
  return json({ cleared_seq: saveClear(getDb(), who.userId, who.lane, terminal, seq as number) });
}
