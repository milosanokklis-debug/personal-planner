import { createHash, randomBytes, randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { appUrl, isAllowedEmail } from "@/lib/auth/google";
import { accessApplies, accessGate, accessRefusal, localEmailFor } from "@/lib/auth/access";

export const SESSION_COOKIE = "session";
const DAY = 86_400_000;
const TTL_MS = 30 * DAY;
const MAX_AGE_MS = 90 * DAY;

export type AuthUser = { id: string; email: string; name: string | null; picture: string | null };
export type Session = { id: string; userId: string };

export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");
const isSecure = () => appUrl().protocol === "https:";

// Attributes shared by every auth cookie; callers add their own maxAge.
export const authCookieBase = () => ({ httpOnly: true, sameSite: "lax" as const, secure: isSecure(), path: "/" });
export const sessionCookieOptions = () => ({ ...authCookieBase(), maxAge: TTL_MS / 1000 });

export async function createSession(userId: string, meta: { userAgent?: string } = {}): Promise<{ token: string; id: string }> {
  const token = randomBytes(32).toString("base64url");
  const id = randomUUID();
  const now = Date.now();
  getDb()
    .prepare(
      "INSERT INTO auth_sessions(id,user_id,token_hash,expires_at,user_agent,last_seen_at) VALUES(?,?,?,?,?,?)",
    )
    .run(
      id,
      userId,
      hashToken(token),
      new Date(now + TTL_MS).toISOString(),
      meta.userAgent ?? null,
      new Date(now).toISOString(),
    );
  return { token, id };
}

type Row = { id: string; user_id: string; expires_at: string; created_at: string };

/** The id getSession gives in local single-user mode; no auth_sessions row has it. */
const LOCAL_SESSION_ID = "local";

/** The id getSession gives a Cloudflare Access sign-in; no auth_sessions row has it either. */
const ACCESS_SESSION_ID = "access";

/**
 * The user a verified, allowed Cloudflare Access email signs in as: the users row with that email, else the one user
 * with an active linked Google account of that email (the owner's own email must be allowed too). Ambiguous: null.
 */
export function accessUserId(email: string): string | null {
  const db = getDb();
  const e = email.trim().toLowerCase();
  const u = db.prepare("SELECT id FROM users WHERE lower(email)=?").get(e) as { id: string } | undefined;
  if (u) return u.id;
  const linked = db
    .prepare(
      `SELECT DISTINCT u.id, u.email FROM linked_accounts la JOIN users u ON u.id = la.user_id
       WHERE la.provider='google' AND la.status='active' AND lower(la.account_email)=?`,
    )
    .all(e) as { id: string; email: string }[];
  return linked.length === 1 && isAllowedEmail(linked[0].email) ? linked[0].id : null;
}

export async function getSession(): Promise<Session | null> {
  // Request headers matter only for Access and local mode; without either, sign-in is the cookie alone, as before.
  const h = accessApplies() || process.env.LOCAL_USER_EMAIL ? await headers() : null;
  const gate = h ? await accessGate(h) : ({ kind: "off" } as const);
  if (gate.kind === "denied") return null;
  if (gate.kind === "ok") {
    // Access is the sign-in: the JWT's email names the account, whatever cookie the browser sends.
    const userId = accessUserId(gate.email);
    return userId ? { id: ACCESS_SESSION_ID, userId } : null;
  }
  const local = h && process.env.LOCAL_USER_EMAIL ? localEmailFor(h) : null;
  if (local) {
    // Only this account, whatever cookie the browser sends.
    const u = getDb().prepare("SELECT id FROM users WHERE lower(email)=?").get(local) as { id: string } | undefined;
    return u && isAllowedEmail(local) ? { id: LOCAL_SESSION_ID, userId: u.id } : null;
  }
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = getDb();
  const row = db
    .prepare("SELECT id,user_id,expires_at,created_at FROM auth_sessions WHERE token_hash=?")
    .get(hashToken(token)) as Row | undefined;
  if (!row) return null;
  const now = Date.now();
  const createdAt = Date.parse(row.created_at);
  if (Date.parse(row.expires_at) <= now || (Number.isFinite(createdAt) && createdAt + MAX_AGE_MS <= now)) {
    db.prepare("DELETE FROM auth_sessions WHERE id=?").run(row.id);
    return null;
  }
  const owner = db.prepare("SELECT email FROM users WHERE id=?").get(row.user_id) as { email: string } | undefined;
  if (!owner || !isAllowedEmail(owner.email)) {
    db.prepare("DELETE FROM auth_sessions WHERE id=?").run(row.id);
    return null;
  }
  const expiresAt = new Date(Math.min(now + TTL_MS, Number.isFinite(createdAt) ? createdAt + MAX_AGE_MS : Infinity)).toISOString();
  db.prepare("UPDATE auth_sessions SET expires_at=?, last_seen_at=? WHERE id=?").run(
    expiresAt,
    new Date(now).toISOString(),
    row.id,
  );
  return { id: row.id, userId: row.user_id };
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  const s = await getSession();
  if (!s) return null;
  const u = getDb().prepare("SELECT id,email,name,picture FROM users WHERE id=?").get(s.userId) as
    | AuthUser
    | undefined;
  return u ?? null;
}

export async function requireUser(): Promise<AuthUser> {
  const u = await getCurrentUser();
  if (u) return u;
  redirect("/login");
}

/** For app APIs: the verified user, or a 401 Response (403 when Cloudflare Access refuses the request). */
export async function requireApiUser(): Promise<AuthUser | Response> {
  const u = await getCurrentUser();
  if (u) return u;
  const refused = accessApplies() ? await accessRefusal(await headers()) : null;
  return refused ?? Response.json({ error: "unauthorized" }, { status: 401 });
}
