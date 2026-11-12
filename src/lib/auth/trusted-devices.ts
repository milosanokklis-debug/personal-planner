import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { deriveKey } from "@/lib/crypto";
import { getDb } from "@/lib/db";
import { authCookieBase } from "@/lib/auth/session";

const TRUSTED_COOKIE = "trusted_device";
const TTL_S = 30 * 86_400;
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const sign = (token: string) => createHmac("sha256", deriveKey("trusted-device")).update(token).digest("base64url");

export async function createTrustedDevice(userId: string, userAgent: string | null) {
  const token = randomBytes(32).toString("base64url");
  getDb()
    .prepare(
      "INSERT INTO trusted_devices(id,user_id,token_hash,label,user_agent,last_used_at,expires_at) VALUES(?,?,?,?,?,?,?)",
    )
    .run(
      randomUUID(),
      userId,
      sha256(token),
      userAgent ? userAgent.slice(0, 80) : null,
      userAgent,
      new Date().toISOString(),
      new Date(Date.now() + TTL_S * 1000).toISOString(),
    );
  (await cookies()).set(TRUSTED_COOKIE, `${token}.${sign(token)}`, { ...authCookieBase(), maxAge: TTL_S });
}

/** True when the request's trusted cookie is valid, unexpired, unrevoked and belongs to userId. */
export async function isTrustedDevice(userId: string): Promise<boolean> {
  const v = (await cookies()).get(TRUSTED_COOKIE)?.value;
  if (!v) return false;
  const i = v.lastIndexOf(".");
  if (i < 1) return false;
  const token = v.slice(0, i);
  const a = Buffer.from(v.slice(i + 1));
  const b = Buffer.from(sign(token));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  const now = new Date().toISOString();
  return (
    getDb()
      .prepare(
        "UPDATE trusted_devices SET last_used_at=? WHERE token_hash=? AND user_id=? AND revoked_at IS NULL AND expires_at>?",
      )
      .run(now, sha256(token), userId, now).changes === 1
  );
}

export async function listTrustedDevices(userId: string) {
  return getDb()
    .prepare(
      `SELECT id, label, user_agent AS userAgent, last_used_at AS lastUsedAt, expires_at AS expiresAt
       FROM trusted_devices WHERE user_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY created_at DESC`,
    )
    .all(userId, new Date().toISOString()) as {
    id: string;
    label: string | null;
    userAgent: string | null;
    lastUsedAt: string | null;
    expiresAt: string;
  }[];
}

export const revokeTrustedDevice = (userId: string, id: string): boolean =>
  getDb()
    .prepare("UPDATE trusted_devices SET revoked_at=? WHERE id=? AND user_id=? AND revoked_at IS NULL")
    .run(new Date().toISOString(), id, userId).changes === 1;

export const revokeAllTrustedDevices = (userId: string) =>
  void getDb()
    .prepare("UPDATE trusted_devices SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL")
    .run(new Date().toISOString(), userId);
