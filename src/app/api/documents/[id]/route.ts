import { originOk, json } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { deleteDocument, getDocument } from "@/lib/documents/store";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const db = getDb();
  if (!getDocument(db, user.id, id)) return json({ error: "not found" }, 404);
  deleteDocument(db, user.id, id);
  return json({ ok: true });
}
