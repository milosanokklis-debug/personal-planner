import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { accessGate } from "@/lib/auth/access";
import { cookies } from "next/headers";
import { decodeIdToken } from "arctic";
import { STATE_COOKIE, VERIFIER_COOKIE, appRedirect, googleClient, isAllowedEmail } from "@/lib/auth/google";
import { SESSION_COOKIE, accessUserId, createSession, sessionCookieOptions } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

function safeEq(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const reject = (code: string) => NextResponse.redirect(appRedirect(`/login?error=${code}`));

export async function GET(req: NextRequest) {
  const gate = await accessGate(req.headers);
  if (gate.kind === "denied") return Response.json({ error: "forbidden" }, { status: 403 });
  // Under Access the JWT's email is the sign-in (getSession): this Google login must land on that same user.
  const accessEmail = gate.kind === "ok" ? gate.email : null;
  const accessUser = accessEmail ? accessUserId(accessEmail) : null;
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

  const db = getDb();
  // A Google account linked to an owner signs in as that owner. The allowlist is checked against the owner's email; nothing is written.
  // The same Google sub may be linked by more than one user (UNIQUE is per user). Fail closed when it is ambiguous.
  const linkedRows = db
    .prepare("SELECT DISTINCT user_id FROM linked_accounts WHERE provider='google' AND external_id=?")
    .all(sub) as { user_id: string }[];
  if (linkedRows.length > 1) return reject("not_allowed");
  const linked = linkedRows[0] as { user_id: string } | undefined;
  let userId: string;
  if (linked) {
    // If this sub is another user's primary login, refuse rather than sign in as the linked owner.
    const primary = db.prepare("SELECT id FROM users WHERE google_sub=?").get(sub) as { id: string } | undefined;
    if (primary && primary.id !== linked.user_id) return reject("not_allowed");
    const owner = db.prepare("SELECT email FROM users WHERE id=?").get(linked.user_id) as { email: string } | undefined;
    if (!owner || !isAllowedEmail(owner.email)) return reject("not_allowed");
    if (accessEmail && linked.user_id !== accessUser) return reject("access_mismatch");
    userId = linked.user_id;
  } else {
    if (!isAllowedEmail(email)) return reject("not_allowed");
    // Under Access, a known account must be the Access user; otherwise the Google email must be the Access email.
    const known = db.prepare("SELECT id FROM users WHERE google_sub=?").get(sub) as { id: string } | undefined;
    if (accessEmail && (accessUser ? known?.id !== accessUser : email.trim().toLowerCase() !== accessEmail)) return reject("access_mismatch");
    const nm = typeof name === "string" ? name : null;
    const pic = typeof picture === "string" ? picture : null;
    // The Access user keeps its email: that is how getSession finds it, whatever the Google email is.
    const keepEmail = accessUser && known?.id === accessUser ? 1 : 0;
    userId = db.transaction(() => {
      const u = db
        .prepare(
          `INSERT INTO users(id,google_sub,email,name,picture) VALUES(?,?,?,?,?)
           ON CONFLICT(google_sub) DO UPDATE SET email=CASE WHEN ? THEN users.email ELSE excluded.email END,
           name=excluded.name,picture=excluded.picture,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
           RETURNING id`,
        )
        .get(randomUUID(), sub, email, nm, pic, keepEmail) as { id: string };
      db.prepare("INSERT OR IGNORE INTO user_settings(id,user_id) VALUES(?,?)").run(randomUUID(), u.id);
      return u.id;
    })();
  }

  const { token } = await createSession(userId, { userAgent: req.headers.get("user-agent") ?? undefined });
  jar.set(SESSION_COOKIE, token, sessionCookieOptions());
  return NextResponse.redirect(appRedirect("/ops/work-mode"));
}
