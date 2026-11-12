import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { generateCodeVerifier, generateState } from "arctic";
import { authCookieBase, requireApiUser } from "@/lib/auth/session";
import { LINK_COOKIE_MAX_AGE, LINK_STATE_COOKIE, LINK_VERIFIER_COOKIE, linkAuthUrl } from "@/lib/integrations/google/oauth";

export async function GET(_req: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const state = generateState();
  const verifier = generateCodeVerifier();
  const jar = await cookies();
  const opts = { ...authCookieBase(), maxAge: LINK_COOKIE_MAX_AGE };
  jar.set(LINK_STATE_COOKIE, state, opts);
  jar.set(LINK_VERIFIER_COOKIE, verifier, opts);
  return NextResponse.redirect(linkAuthUrl(state, verifier));
}
