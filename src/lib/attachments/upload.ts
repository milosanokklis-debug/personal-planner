import { json } from "@/lib/auth/origin";
import { MAX_ATTACHMENT_BYTES, SIZE_ERROR } from "./shared";
import { AttachmentError } from "./store";

/** Multipart overhead allowed on top of the file itself. */
const SLACK = 64 * 1024;

/** A multipart upload's form and its file, at most MAX_ATTACHMENT_BYTES, or the refusal. */
export async function readUpload(req: Request): Promise<{ form: FormData; name: string; bytes: Uint8Array } | Response> {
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
  return { form, name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
}

/** `fn`'s result as JSON, or an AttachmentError as its status; anything else is logged as a 500. */
export function attachmentJson(fn: () => unknown): Response {
  try {
    return json(fn());
  } catch (e) {
    if (e instanceof AttachmentError) return json({ error: e.message }, e.status);
    console.error(`attachments: ${e instanceof Error ? e.message : e}`);
    return json({ error: "Upload failed." }, 500);
  }
}
