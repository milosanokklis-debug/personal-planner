import { json, readBody } from "@/lib/auth/origin";
import { consoleMessageId, CONSOLE_WHERE, linkToMessage } from "@/lib/attachments/store";
import { getDb } from "@/lib/db";
import { consoleAuth, prepareConsoleMessage } from "@/lib/ops/console";
import { hubFailureResponse, withHub } from "@/lib/ops/hub";

type Ctx = { params: Promise<{ lane: string }> };

/** An owner message {text, attachments?}; it waits for the lane's next console turn. The hub gets text only. */
export async function POST(req: Request, ctx: Ctx) {
  const who = await consoleAuth(req, ctx, true);
  if (who instanceof Response) return who;
  const msg = prepareConsoleMessage(who.userId, await readBody(req));
  if (!msg.ok) return json({ error: msg.error }, msg.status);
  const r = await withHub((c) => c.postConsoleMessage(who.lane, msg.text), { ownerFrom: req });
  if (!r.ok) return hubFailureResponse(r);
  if (!msg.files.length) return json(r.value, 201);
  try {
    linkToMessage(getDb(), who.userId, msg.files.map((f) => f.id), consoleMessageId(who.lane, r.value.seq), CONSOLE_WHERE);
  } catch (e) {
    console.error(`console: linking attachments to ${who.lane}:${r.value.seq} failed: ${e instanceof Error ? e.message : e}`);
    return json(r.value, 201);
  }
  return json({ ...r.value, attachments: msg.files }, 201);
}
