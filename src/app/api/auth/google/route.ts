import { NextResponse, type NextRequest } from "next/server";
import { accessRefusal } from "@/lib/auth/access";
import { cookies } from "next/headers";
import { generateCodeVerifier, generateState } from "arctic";
import { STATE_COOKIE, VERIFIER_COOKIE, googleClient } from "@/lib/auth/google";
import { authCookieBase } from "@/lib/auth/session";

export async function GET(req: NextRequest) {
  const refused = await accessRefusal(req.headers);
  if (refused) return refused;
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient().createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  const jar = await cookies();
  const opts = { ...authCookieBase(), maxAge: 600 };
  jar.set(STATE_COOKIE, state, opts);
  jar.set(VERIFIER_COOKIE, verifier, opts);
  return NextResponse.redirect(url);
}
