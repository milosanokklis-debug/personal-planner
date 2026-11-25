import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { listMessages, postMessage, validateChat } from "@/lib/ops/chat";
import { conciergeConfigured } from "@/lib/ops/concierge";

/** The chat thread (last 100 messages) and whether the concierge is configured. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  return json({ configured: conciergeConfigured(), messages: listMessages(getDb(), user.id) });
}

/** Body {text, id?}: stored first, then sent. 200 when the concierge answered, 202 when it is queued. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateChat(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  try {
    const message = await postMessage(getDb(), user.id, v.id, v.text);
    return json({ message }, message.state === "queued" ? 202 : 200);
  } catch (e) {
    if (e instanceof Error && e.message === "id_taken") return json({ error: "id_taken" }, 409);
    throw e;
  }
}
