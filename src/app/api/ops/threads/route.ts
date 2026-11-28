import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { conciergeConfigured } from "@/lib/ops/concierge";
import { conversationOf, listThread, postThreadMessage, validateScope, validateThread } from "@/lib/ops/threads";

/** ?lane=work&project=owner/repo or ?lane=personal: that thread's last 100 messages and whether the concierge is set up. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const p = new URL(req.url).searchParams;
  const scope = validateScope(p.get("lane"), p.get("project"));
  if (!scope.ok) return json({ error: scope.error }, 400);
  return json({ configured: conciergeConfigured(), messages: listThread(getDb(), user.id, conversationOf(scope.value)) });
}

/** Body {text, id?, lane, project?}: stored first, then sent. 200 when the concierge answered, 202 when queued. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const v = validateThread(await readBody(req));
  if (!v.ok) return json({ error: v.error }, 400);
  try {
    const message = await postThreadMessage(getDb(), user.id, v.value);
    return json({ message }, message.state === "queued" ? 202 : 200);
  } catch (e) {
    if (e instanceof Error && e.message === "id_taken") return json({ error: "id_taken" }, 409);
    throw e;
  }
}
