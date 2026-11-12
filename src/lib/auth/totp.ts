import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { decrypt, encrypt } from "@/lib/crypto";
import { getDb } from "@/lib/db";

const ALPHA = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP = 30;
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60_000;

function b32encode(buf: Buffer): string {
  let bits = 0;
  let val = 0;
  let out = "";
  for (const b of buf) {
    val = (val << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHA[(val >>> (bits - 5)) & 31];
      bits -= 5;
    }
    val &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHA[(val << (5 - bits)) & 31];
  return out;
}

function b32decode(s: string): Buffer {
  let bits = 0;
  let val = 0;
  const out: number[] = [];
  for (const c of s.replace(/=+$/, "").toUpperCase()) {
    const i = ALPHA.indexOf(c);
    if (i < 0) throw new Error("invalid base32");
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((val >>> (bits - 8)) & 255);
      bits -= 8;
      val &= (1 << bits) - 1;
    }
  }
  return Buffer.from(out);
}

export const generateSecret = () => b32encode(randomBytes(20));

const stepOf = (timeSeconds: number) => Math.floor(timeSeconds / STEP);

function hotp(key: Buffer, counter: number): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = createHmac("sha1", key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = (h.readUInt32BE(o) & 0x7fffffff) % 1_000_000;
  return String(n).padStart(6, "0");
}

const keyOf = (secret: string | Buffer) => (typeof secret === "string" ? b32decode(secret) : secret);

export const totpAt = (secret: string | Buffer, timeSeconds: number): string =>
  hotp(keyOf(secret), stepOf(timeSeconds));

/** Matched step within the +-1 window, or null. */
function verifyTotp(secret: string | Buffer, code: string, nowMs = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const key = keyOf(secret);
  const cur = stepOf(nowMs / 1000);
  let found: number | null = null;
  for (const s of [cur - 1, cur, cur + 1]) {
    if (timingSafeEqual(Buffer.from(hotp(key, s)), Buffer.from(code)) && found === null) found = s;
  }
  return found;
}

export const otpauthUri = (email: string, secret: string) =>
  `otpauth://totp/Golem%20Planner:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent("Golem Planner")}`;

export type Cred = {
  id: string;
  secret_enc: string;
  confirmed_at: string | null;
  last_used_step: number | null;
  failed_attempts: number;
  locked_until: string | null;
};

export const getCredential = (userId: string) =>
  getDb().prepare("SELECT * FROM totp_credentials WHERE user_id=?").get(userId) as Cred | undefined;

export async function hasConfirmedTotp(userId: string): Promise<boolean> {
  return !!getCredential(userId)?.confirmed_at;
}

/** Create or replace an unconfirmed credential; null if a confirmed one exists. */
export function startEnrollment(userId: string): string | null {
  const secret = generateSecret();
  const { changes } = getDb()
    .prepare(
      `INSERT INTO totp_credentials(id,user_id,secret_enc) VALUES(?,?,?)
       ON CONFLICT(user_id) DO UPDATE SET secret_enc=excluded.secret_enc,
       last_used_step=NULL, failed_attempts=0, locked_until=NULL
       WHERE totp_credentials.confirmed_at IS NULL`,
    )
    .run(randomUUID(), userId, encrypt(secret));
  return changes === 1 ? secret : null;
}

export const isLocked = (c: Cred, now = Date.now()) => !!c.locked_until && Date.parse(c.locked_until) > now;

/** Register a failed attempt (shared by TOTP and recovery); locks after 5. Atomic in SQL. */
export function recordFailure(userId: string, now = Date.now()) {
  const iso = new Date(now).toISOString();
  getDb()
    .prepare(
      `UPDATE totp_credentials SET
         failed_attempts = CASE WHEN locked_until IS NOT NULL AND locked_until <= @now THEN 1 ELSE failed_attempts + 1 END,
         locked_until = CASE WHEN locked_until IS NOT NULL AND locked_until <= @now THEN NULL
           WHEN failed_attempts + 1 >= @max THEN @until ELSE NULL END
       WHERE user_id = @userId`,
    )
    .run({ now: iso, max: MAX_FAILS, until: new Date(now + LOCK_MS).toISOString(), userId });
}

export const resetFailures = (userId: string) =>
  void getDb().prepare("UPDATE totp_credentials SET failed_attempts=0, locked_until=NULL WHERE user_id=?").run(userId);

/** Checks the code and consumes its step (replay-safe). */
export function consumeCode(userId: string, code: string, now = Date.now()): boolean {
  const c = getCredential(userId);
  if (!c) return false;
  const step = verifyTotp(decrypt(c.secret_enc), code, now);
  if (step === null) return false;
  return (
    getDb()
      .prepare("UPDATE totp_credentials SET last_used_step=? WHERE user_id=? AND (last_used_step IS NULL OR last_used_step<?)")
      .run(step, userId, step).changes === 1
  );
}
