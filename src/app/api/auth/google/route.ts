import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { generateCodeVerifier, generateState } from "arctic";
import { STATE_COOKIE, VERIFIER_COOKIE, googleClient } from "@/lib/auth/google";
import { authCookieBase } from "@/lib/auth/session";

// The parameter is unused, but tests/core/auth.test.ts calls GET(req) and tsc checks that file.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function GET(_req: NextRequest) {
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = googleClient().createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  const jar = await cookies();
  const opts = { ...authCookieBase(), maxAge: 600 };
  jar.set(STATE_COOKIE, state, opts);
  jar.set(VERIFIER_COOKIE, verifier, opts);
  return NextResponse.redirect(url);
}
