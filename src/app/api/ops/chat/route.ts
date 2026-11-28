import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { validateAttachmentIds } from "@/lib/attachments/shared";
import { AttachmentError, type Where, linkToMessage, unlinkMessage, withAttachments } from "@/lib/attachments/store";
import { listMessages, postMessage, validateChat } from "@/lib/ops/chat";
import { conciergeConfigured } from "@/lib/ops/concierge";

const CONCIERGE: Where = { scope: "concierge", project: null };

/** The chat thread (last 100 messages) and whether the concierge is configured. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- route handler signature
export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const db = getDb();
  return json({ configured: conciergeConfigured(), messages: withAttachments(db, user.id, listMessages(db, user.id), CONCIERGE) });
}

/** Body {text, id?, attachments?: ids}: stored first, then sent. 200 when the concierge answered, 202 when it is queued. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const v = validateChat(body);
  if (!v.ok) return json({ error: v.error }, 400);
  const files = validateAttachmentIds(body.attachments);
  if (!files.ok) return json({ error: files.error }, 400);
  const db = getDb();
  // Linked before the message is stored, so its first delivery already carries the attachment note.
  try {
    linkToMessage(db, user.id, files.ids, v.id, CONCIERGE);
  } catch (e) {
    if (e instanceof AttachmentError) return json({ error: e.message }, e.status);
    throw e;
  }
  try {
    const [message] = withAttachments(db, user.id, [await postMessage(db, user.id, v.id, v.text)], CONCIERGE);
    return json({ message }, message.state === "queued" ? 202 : 200);
  } catch (e) {
    unlinkMessage(db, user.id, v.id, CONCIERGE);
    if (e instanceof Error && e.message === "id_taken") return json({ error: "id_taken" }, 409);
    throw e;
  }
}
