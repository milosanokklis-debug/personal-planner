import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { decodeIdToken } from "arctic";
import { STATE_COOKIE, VERIFIER_COOKIE, appRedirect, googleClient, isAllowedEmail } from "@/lib/auth/google";
import { SESSION_COOKIE, createSession, markSessionVerified, sessionCookieOptions } from "@/lib/auth/session";
import { isTrustedDevice } from "@/lib/auth/trusted-devices";
import { getDb } from "@/lib/db";

function safeEq(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const reject = (code: string) => NextResponse.redirect(appRedirect(`/login?error=${code}`));

export async function GET(req: NextRequest) {
  const jar = await cookies();
  const cookieState = jar.get(STATE_COOKIE)?.value;
  const verifier = jar.get(VERIFIER_COOKIE)?.value;
  jar.delete(STATE_COOKIE);
  jar.delete(VERIFIER_COOKIE);

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  // State/verifier mismatch stays a bare 400 (tests rely on it).
  if (!cookieState || !verifier || !state || !safeEq(state, cookieState)) {
    return new NextResponse(null, { status: 400 });
  }
  // Google error redirect (user cancelled) or no code: back to the login page.
  if (!code) return reject("oauth_failed");

  let claims: Record<string, unknown>;
  try {
    const tokens = await googleClient().validateAuthorizationCode(code, verifier);
    claims = decodeIdToken(tokens.idToken()) as Record<string, unknown>;
  } catch {
    return reject("oauth_failed");
  }

  const { sub, email, email_verified, name, picture } = claims;
  if (typeof sub !== "string" || typeof email !== "string") return reject("oauth_failed");
  if (email_verified !== true) return reject("unverified_email");
  if (!isAllowedEmail(email)) return reject("not_allowed");

  const db = getDb();
  const nm = typeof name === "string" ? name : null;
  const pic = typeof picture === "string" ? picture : null;
  const userId = db.transaction(() => {
    const u = db
      .prepare(
        `INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)
         ON CONFLICT(google_sub) DO UPDATE SET email=excluded.email,name=excluded.name,picture=excluded.picture,
         updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
         RETURNING id`,
      )
      .get(randomUUID(), sub, email, nm, pic) as { id: string };
    db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(?,?)").run(randomUUID(), u.id);
    return u.id;
  })();

  const { token, id } = await createSession(userId, { userAgent: req.headers.get("user-agent") ?? undefined });
  jar.set(SESSION_COOKIE, token, sessionCookieOptions());
  if (await isTrustedDevice(userId)) {
    markSessionVerified(id);
    return NextResponse.redirect(appRedirect("/calendar"));
  }
  return NextResponse.redirect(appRedirect("/2fa"));
}
