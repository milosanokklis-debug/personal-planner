import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { removeMissing } from "@/lib/integrations/store";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const db = getDb();
  const cal = db
    .prepare("SELECT linked_account_id a, external_id e FROM calendars WHERE id=? AND user_id=?")
    .get(id, u.id) as { a: string; e: string } | undefined;
  if (!cal) return json({ error: "not found" }, 404);
  const { included } = await readBody(req);
  if (typeof included !== "boolean") return json({ error: "included must be a boolean" }, 400);
  db.transaction(() => {
    db.prepare("UPDATE calendars SET included=? WHERE id=? AND user_id=?").run(included ? 1 : 0, id, u.id);
    if (!included) db.prepare("UPDATE calendars SET sync_token=NULL WHERE id=? AND user_id=?").run(id, u.id);
    if (!included) removeMissing(db, u.id, "google", `${cal.a}:${cal.e}:`, []);
  })();
  return json({ ok: true });
}
