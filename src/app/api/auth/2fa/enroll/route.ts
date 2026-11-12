import QRCode from "qrcode";
import { getDb } from "@/lib/db";
import { guardPost, json, readBody } from "@/lib/auth/origin";
import { markSessionVerified } from "@/lib/auth/session";
import { replaceRecoveryCodes } from "@/lib/auth/recovery";
import { consumeCode, getCredential, isLocked, otpauthUri, recordFailure, resetFailures, startEnrollment } from "@/lib/auth/totp";

export async function POST(req: Request) {
  const s = await guardPost(req);
  if (s instanceof Response) return s;
  const body = await readBody(req);
  // Read the credential after the await so the lock/consume check below is atomic.
  const cred = getCredential(s.userId);
  // Re-enrolling would let a Google-only session replace the second factor.
  if (cred?.confirmed_at) return json({ error: "already_enrolled" }, 409);

  if (typeof body.code !== "string") {
    const secret = startEnrollment(s.userId);
    if (!secret) return json({ error: "already_enrolled" }, 409);
    const email = (getDb().prepare("SELECT email FROM users WHERE id=?").get(s.userId) as { email: string }).email;
    const uri = otpauthUri(email, secret);
    return json({ secret, otpauthUri: uri, qrDataUrl: await QRCode.toDataURL(uri) });
  }

  if (!cred) return json({ error: "invalid_code" }, 401);
  if (isLocked(cred)) return json({ error: "locked" }, 429);
  if (!consumeCode(s.userId, body.code)) {
    recordFailure(s.userId);
    return json({ error: "invalid_code" }, 401);
  }
  getDb().prepare("UPDATE totp_credentials SET confirmed_at=? WHERE user_id=?").run(new Date().toISOString(), s.userId);
  resetFailures(s.userId);
  const recoveryCodes = replaceRecoveryCodes(s.userId);
  markSessionVerified(s.id);
  return json({ recoveryCodes });
}
