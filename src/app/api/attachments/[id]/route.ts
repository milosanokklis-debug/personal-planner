import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { deleteAttachment, fileResponse, getAttachment } from "@/lib/attachments/store";

type Ctx = { params: Promise<{ id: string }> };

/** The owner's file, as a forced download. */
export async function GET(_req: Request, { params }: Ctx) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const a = getAttachment(getDb(), user.id, (await params).id);
  if (!a) return json({ error: "not found" }, 404);
  return fileResponse(a);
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
