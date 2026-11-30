import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { validateAttachmentIds } from "@/lib/attachments/shared";
import { AttachmentError, linkToMessage, threadWhere, unlinkMessage, withAttachments } from "@/lib/attachments/store";
import { conciergeConfigured } from "@/lib/ops/concierge";
import { conversationOf, listThread, postThreadMessage, validateScope, validateThread } from "@/lib/ops/threads";

/** ?lane=work&project=owner/repo or ?lane=personal: that thread's last 100 messages and whether the concierge is set up. */
export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const p = new URL(req.url).searchParams;
  const scope = validateScope(p.get("lane"), p.get("project"));
  if (!scope.ok) return json({ error: scope.error }, 400);
  const db = getDb();
  return json({ configured: conciergeConfigured(scope.value.lane), messages: withAttachments(db, user.id, listThread(db, user.id, conversationOf(scope.value)), threadWhere(scope.value)) });
}

/** Body {text, id?, lane, project?}: stored first, then sent. 200 when the concierge answered, 202 when queued. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const v = validateThread(body);
  if (!v.ok) return json({ error: v.error }, 400);
  // Attachments: linked before the message is stored (so its first send has the note), only within this thread's scope.
  const files = validateAttachmentIds(body.attachments);
  if (!files.ok) return json({ error: files.error }, 400);
  const db = getDb();
  const where = threadWhere(v.value);
  try {
    linkToMessage(db, user.id, files.ids, v.value.id, where);
  } catch (e) {
    if (e instanceof AttachmentError) return json({ error: e.message }, e.status);
    throw e;
  }
  try {
    const stored = await postThreadMessage(db, user.id, v.value);
    // A reused id from another thread: its files must not join that thread.
    if (files.ids.length && (stored.lane !== v.value.lane || stored.project !== v.value.project)) {
      unlinkMessage(db, user.id, v.value.id, where);
      return json({ error: "id_taken" }, 409);
    }
    const [message] = withAttachments(db, user.id, [stored], where);
    return json({ message }, message.state === "queued" ? 202 : 200);
  } catch (e) {
    unlinkMessage(db, user.id, v.value.id, where);
    if (e instanceof Error && e.message === "id_taken") return json({ error: "id_taken" }, 409);
    throw e;
  }
}
