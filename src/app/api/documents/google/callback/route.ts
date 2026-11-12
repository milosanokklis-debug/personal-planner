import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { decodeIdToken } from "arctic";
import { appRedirect } from "@/lib/auth/google";
import { getCurrentUser } from "@/lib/auth/session";
import { encrypt } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { upsertGrant } from "@/lib/documents/store";
import {
  DOCS_ACCOUNT_COOKIE,
  DOCS_STATE_COOKIE,
  DOCS_VERIFIER_COOKIE,
  DRIVE_FILE_SCOPE,
} from "@/lib/integrations/google/docs-oauth";

const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const back = (q: string) => NextResponse.redirect(appRedirect(`/documents?${q}`));

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appRedirect("/login"));

  const jar = await cookies();
  const cookieState = jar.get(DOCS_STATE_COOKIE)?.value;
  const verifier = jar.get(DOCS_VERIFIER_COOKIE)?.value;
  const accountId = jar.get(DOCS_ACCOUNT_COOKIE)?.value;
  jar.delete(DOCS_STATE_COOKIE);
  jar.delete(DOCS_VERIFIER_COOKIE);
  jar.delete(DOCS_ACCOUNT_COOKIE);

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!cookieState || !verifier || !state || !safeEq(state, cookieState)) return back("error=state");
  if (!code) return back("error=oauth_failed");

  const db = getDb();
  const acc = accountId
    ? (db.prepare("SELECT external_id FROM linked_accounts WHERE id=? AND user_id=? AND provider='google'").get(accountId, user.id) as
        | { external_id: string }
        | undefined)
    : undefined;
  if (!accountId || !acc) return back("error=account_mismatch");

  let sub: unknown, access: string, refresh: string | null, expires: string, scopes: string;
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: appRedirect("/api/documents/google/callback").toString(),
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      }),
    });
    const t = (await res.json()) as { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string; id_token?: string };
    if (!res.ok || !t.access_token || !t.id_token) return back("error=oauth_failed");
    ({ sub } = decodeIdToken(t.id_token) as Record<string, unknown>);
    access = t.access_token;
    refresh = t.refresh_token ?? null;
    expires = new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString();
    scopes = t.scope ?? "";
  } catch {
    return back("error=oauth_failed");
  }
  if (typeof sub !== "string" || sub !== acc.external_id) return back("error=account_mismatch");
  if (!scopes.split(" ").includes(DRIVE_FILE_SCOPE)) return back("error=insufficient_scope");

  upsertGrant(db, user.id, {
    linkedAccountId: accountId,
    scopes,
    accessTokenEnc: encrypt(access),
    refreshTokenEnc: refresh ? encrypt(refresh) : null,
    expiresAt: expires,
  });
  return back("connected=1");
}
