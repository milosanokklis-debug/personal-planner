import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { MIME_BY_EXT, disposition, extOf } from "@/lib/attachments/shared";
import { deleteAttachment, getAttachment } from "@/lib/attachments/store";

type Ctx = { params: Promise<{ id: string }> };

/** The owner's file, as a forced download. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const a = getAttachment(getDb(), user.id, (await params).id);
  if (!a) return json({ error: "not found" }, 404);
  // Only allowlisted types are stored; anything else is served as opaque bytes.
  const type = MIME_BY_EXT[extOf(a.name)] === a.mime ? a.mime : "application/octet-stream";
  return new Response(new Uint8Array(a.bytes), {
    headers: {
      "content-type": type,
      "content-length": String(a.bytes.byteLength),
      "content-disposition": disposition(a.name),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

/** Removes an upload that has not been sent yet. */
export async function DELETE(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const r = deleteAttachment(getDb(), user.id, (await params).id);
  if (r === "not_found") return json({ error: "not found" }, 404);
  if (r === "linked") return json({ error: "That attachment was already sent and can't be removed." }, 409);
  return json({ ok: true });
}
