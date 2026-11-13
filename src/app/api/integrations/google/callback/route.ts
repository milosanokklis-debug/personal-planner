import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { decodeIdToken } from "arctic";
import { appRedirect } from "@/lib/auth/google";
import { getCurrentUser } from "@/lib/auth/session";
import { encrypt } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { startPlanRun } from "../../start-run";
import { GOOGLE_REQUIRED_SCOPES, LINK_STATE_COOKIE, LINK_VERIFIER_COOKIE, linkClient } from "@/lib/integrations/google/oauth";

const safeEq = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};
const back = (q: string) => NextResponse.redirect(appRedirect(`/accounts?${q}`));

export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(appRedirect("/login"));

  const jar = await cookies();
  const cookieState = jar.get(LINK_STATE_COOKIE)?.value;
  const verifier = jar.get(LINK_VERIFIER_COOKIE)?.value;
  jar.delete(LINK_STATE_COOKIE);
  jar.delete(LINK_VERIFIER_COOKIE);

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (!cookieState || !verifier || !state || !safeEq(state, cookieState)) return back("error=state_mismatch");
  if (!code) return back("error=oauth_failed");

  let sub: unknown, email: unknown, access: string, refresh: string | null, expires: string, scopes: string;
  try {
    const t = await linkClient().validateAuthorizationCode(code, verifier);
    const claims = decodeIdToken(t.idToken()) as Record<string, unknown>;
    ({ sub, email } = claims);
    access = t.accessToken();
    refresh = t.hasRefreshToken() ? t.refreshToken() : null;
    expires = t.accessTokenExpiresAt().toISOString();
    scopes = t.hasScopes() ? t.scopes().join(" ") : "";
  } catch {
    return back("error=oauth_failed");
  }
  if (typeof sub !== "string" || typeof email !== "string") return back("error=oauth_failed");
  const granted = new Set(scopes.split(" "));
  if (!GOOGLE_REQUIRED_SCOPES.every((s) => granted.has(s))) return back("error=insufficient_scope");

  getDb()
    .prepare(
      `INSERT INTO linked_accounts(id,user_id,provider,external_id,account_email,scopes,access_token_enc,refresh_token_enc,expires_at,status,last_error)
       VALUES(?,?,'google',?,?,?,?,?,?,'active',NULL)
       ON CONFLICT(user_id,provider,external_id) DO UPDATE SET
         account_email=excluded.account_email, scopes=excluded.scopes, access_token_enc=excluded.access_token_enc,
         refresh_token_enc=COALESCE(excluded.refresh_token_enc, linked_accounts.refresh_token_enc),
         expires_at=excluded.expires_at, status='active', last_error=NULL, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    )
    .run(randomUUID(), user.id, sub, email, scopes, encrypt(access), refresh ? encrypt(refresh) : null, expires);
  startPlanRun(user);
  return back("linked=google");
}
