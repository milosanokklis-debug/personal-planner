import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { getDocsAccessToken } from "@/lib/integrations/google/docs-tokens";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const developerKey = process.env.GOOGLE_PICKER_API_KEY;
  const appId = process.env.GOOGLE_CLOUD_PROJECT_NUMBER;
  if (!developerKey || !appId) return json({ error: "misconfigured" }, 500);
  const body = (await readBody(req)) as { accountId?: unknown } | null;
  const accountId = typeof body?.accountId === "string" ? body.accountId : "";
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM linked_accounts WHERE id=? AND user_id=?").get(accountId, user.id)) return json({ error: "not_found" }, 404);
  const r = await getDocsAccessToken(db, user.id, accountId);
  if (!r.ok) {
    if (r.reason === "no_grant") return json({ needsConnect: true }, 404);
    if (r.reason === "reauth") return json({ needsConnect: true }, 409);
    return json({ error: "refresh_failed" }, 502);
  }
  return Response.json(
    { accessToken: r.token, expiresAt: r.expiresAt, developerKey, appId },
    { headers: { "Cache-Control": "no-store" } },
  );
}
