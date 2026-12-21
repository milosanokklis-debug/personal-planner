import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { saveAttachment, validateWhere } from "@/lib/attachments/store";
import { attachmentJson, readUpload } from "@/lib/attachments/upload";

/** Multipart {file, scope, project?}: stores one unlinked attachment and returns {id, name, size, mime}. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const up = await readUpload(req);
  if (up instanceof Response) return up;
  const where = validateWhere(up.form.get("scope"), up.form.get("project"));
  if (!where.ok) return json({ error: where.error }, 400);
  return attachmentJson(() => saveAttachment(getDb(), user.id, up, where.value));
}
