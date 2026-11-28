import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { MAX_ATTACHMENT_BYTES, SIZE_ERROR } from "@/lib/attachments/shared";
import { AttachmentError, saveAttachment, validateWhere } from "@/lib/attachments/store";

/** Multipart overhead allowed on top of the file itself. */
const SLACK = 64 * 1024;

/** Multipart {file, scope, project?}: stores one unlinked attachment and returns {id, name, size, mime}. */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const tooLarge = () => json({ error: SIZE_ERROR }, 413);
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_ATTACHMENT_BYTES + SLACK) return tooLarge();
  // Read the body with a cap before parsing, so a huge body never sits in memory.
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_ATTACHMENT_BYTES + SLACK) {
        await reader.cancel().catch(() => {});
        return tooLarge();
      }
      chunks.push(value);
    }
  }
  let form: FormData;
  try {
    const body = new Blob(chunks as BlobPart[]);
    form = await new Request(req.url, { method: "POST", headers: { "content-type": req.headers.get("content-type") ?? "" }, body }).formData();
  } catch {
    return json({ error: "Expected a multipart form with a file." }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) return json({ error: "No file was uploaded." }, 400);
  if (file.size > MAX_ATTACHMENT_BYTES) return tooLarge();
  const where = validateWhere(form.get("scope"), form.get("project"));
  if (!where.ok) return json({ error: where.error }, 400);
  try {
    return json(saveAttachment(getDb(), user.id, { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, where.value));
  } catch (e) {
    if (e instanceof AttachmentError) return json({ error: e.message }, e.status);
    console.error(`attachments: upload failed: ${e instanceof Error ? e.message : e}`);
    return json({ error: "Upload failed." }, 500);
  }
}
