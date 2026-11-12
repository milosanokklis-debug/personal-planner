import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { generateCodeVerifier, generateState } from "arctic";
import { json } from "@/lib/auth/origin";
import { authCookieBase, requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import {
  DOCS_ACCOUNT_COOKIE,
  DOCS_COOKIE_MAX_AGE,
  DOCS_STATE_COOKIE,
  DOCS_VERIFIER_COOKIE,
  docsAuthUrl,
} from "@/lib/integrations/google/docs-oauth";

export async function GET(req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const accountId = new URL(req.url).searchParams.get("accountId") ?? "";
  const acc = getDb()
    .prepare("SELECT account_email FROM linked_accounts WHERE id=? AND user_id=? AND provider='google'")
    .get(accountId, user.id) as { account_email: string } | undefined;
  if (!acc) return json({ error: "not_found" }, 404);
  const state = generateState();
  const verifier = generateCodeVerifier();
  const jar = await cookies();
  const opts = { ...authCookieBase(), maxAge: DOCS_COOKIE_MAX_AGE };
  jar.set(DOCS_STATE_COOKIE, state, opts);
  jar.set(DOCS_VERIFIER_COOKIE, verifier, opts);
  jar.set(DOCS_ACCOUNT_COOKIE, accountId, opts);
  return NextResponse.redirect(docsAuthUrl(state, verifier, acc.account_email));
}
