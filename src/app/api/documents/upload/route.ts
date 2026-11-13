import { originOk, json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { createDocAgent } from "@/lib/documents/agent";
import { MAX_UPLOAD_BYTES, UploadError, handleUpload } from "@/lib/documents/upload";

const SLACK = 64 * 1024;

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const len = Number(req.headers.get("content-length"));
  if (Number.isFinite(len) && len > MAX_UPLOAD_BYTES + SLACK) return json({ error: "That file is too large (max 5 MB)." }, 413);
  const tooLarge = () => json({ error: "That file is too large (max 5 MB)." }, 413);
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (req.body) {
    const reader = req.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_UPLOAD_BYTES + SLACK) {
        await reader.cancel().catch(() => {});
        return tooLarge();
      }
      chunks.push(value);
    }
  }
  let file: FormDataEntryValue | null;
  try {
    const body = new Blob(chunks as BlobPart[]);
    const parsed = new Request(req.url, { method: "POST", headers: { "content-type": req.headers.get("content-type") ?? "" }, body });
    file = (await parsed.formData()).get("file");
  } catch {
    return json({ error: "Expected a multipart form with a file." }, 400);
  }
  if (!(file instanceof File)) return json({ error: "No file was uploaded." }, 400);
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return json(await handleUpload(getDb(), user.id, { name: file.name, bytes }, { agent: createDocAgent(), now: new Date() }));
  } catch (e) {
    if (e instanceof UploadError) return json({ error: e.message }, e.status);
    return json({ error: "Upload failed." }, 500);
  }
}
