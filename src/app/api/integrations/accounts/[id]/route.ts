import { requireApiUser } from "@/lib/auth/session";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { unlinkAccount } from "@/lib/integrations/accounts";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  const db = getDb();
  const acct = db.prepare("SELECT provider FROM linked_accounts WHERE id=? AND user_id=?").get(id, u.id) as
    | { provider: string }
    | undefined;
  if (!acct) return json({ error: "not found" }, 404);
  const body = await readBody(req);
  if (body.plannerHost !== true) return json({ error: "plannerHost must be true" }, 400);
  if (acct.provider !== "google") return json({ error: "only Google accounts can host the planner" }, 400);
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(?,?)").run(crypto.randomUUID(), u.id);
    const r = db.prepare("SELECT prefs FROM user_settings WHERE user_id=?").get(u.id) as { prefs: string };
    let prefs: Record<string, unknown> = {};
    try {
      const p = JSON.parse(r.prefs);
      if (p && typeof p === "object" && !Array.isArray(p)) prefs = p;
    } catch {
      // corrupt prefs: start over
    }
    const sync = prefs.sync && typeof prefs.sync === "object" && !Array.isArray(prefs.sync) ? (prefs.sync as Record<string, unknown>) : {};
    prefs.sync = { ...sync, plannerAccountId: id };
    db.prepare("UPDATE user_settings SET prefs=? WHERE user_id=?").run(JSON.stringify(prefs), u.id);
  })();
  return json({ ok: true });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const u = await requireApiUser();
  if (u instanceof Response) return u;
  const { id } = await ctx.params;
  if (!(await unlinkAccount(getDb(), u.id, id))) return json({ error: "not found" }, 404);
  return json({ ok: true });
}
