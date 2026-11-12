import { getDb } from "@/lib/db";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { getSession } from "@/lib/auth/session";

type Row = { id: string; user_agent: string | null; created_at: string; last_seen_at: string | null };

export async function GET() {
  const s = await getSession();
  if (!s) return json({ error: "unauthorized" }, 401);
  const rows = getDb()
    .prepare("SELECT id,user_agent,created_at,last_seen_at FROM auth_sessions WHERE user_id=? AND expires_at>? ORDER BY created_at DESC, id")
    .all(s.userId, new Date().toISOString()) as Row[];
  return json(
    rows.map((r) => ({
      id: r.id,
      userAgent: r.user_agent,
      createdAt: r.created_at,
      lastSeenAt: r.last_seen_at,
      current: r.id === s.id,
    })),
  );
}

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const s = await getSession();
  if (!s) return json({ error: "unauthorized" }, 401);
  const body = await readBody(req);
  const db = getDb();
  if (typeof body.id === "string") {
    // The UI shows no revoke button for the current session.
    if (body.id === s.id) return json({ error: "bad_request" }, 400);
    const r = db.prepare("DELETE FROM auth_sessions WHERE id=? AND user_id=?").run(body.id, s.userId);
    return r.changes ? json({ ok: true }) : json({ error: "not_found" }, 404);
  }
  if (body.allOthers === true) {
    db.prepare("DELETE FROM auth_sessions WHERE user_id=? AND id<>?").run(s.userId, s.id);
    return json({ ok: true });
  }
  return json({ error: "bad_request" }, 400);
}
