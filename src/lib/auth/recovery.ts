import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Canonical display form: lowercase hex in 5-5-5-5 groups; ignores case, spaces and dashes in input. */
const normalize = (s: string) => {
  const h = s.trim().toLowerCase().replace(/[\s-]/g, "");
  return h.length === 20 ? h.replace(/(.{5})(?=.)/g, "$1-") : h;
};

/** Replace all of a user's recovery codes with 10 fresh ones; returns the plaintext once. */
export function replaceRecoveryCodes(userId: string): string[] {
  const db = getDb();
  const codes = Array.from({ length: 10 }, () => {
    const h = randomBytes(10).toString("hex");
    return `${h.slice(0, 5)}-${h.slice(5, 10)}-${h.slice(10, 15)}-${h.slice(15)}`;
  });
  db.transaction(() => {
    db.prepare("DELETE FROM recovery_codes WHERE user_id=?").run(userId);
    const ins = db.prepare("INSERT INTO recovery_codes(id,user_id,code_hash) VALUES(?,?,?)");
    for (const c of codes) ins.run(randomUUID(), userId, sha256(c));
  })();
  return codes;
}

/** Marks an unused code of this user as used. */
export function consumeRecoveryCode(userId: string, code: string): boolean {
  return (
    getDb()
      .prepare("UPDATE recovery_codes SET used_at=? WHERE user_id=? AND code_hash=? AND used_at IS NULL")
      .run(new Date().toISOString(), userId, sha256(normalize(code))).changes === 1
  );
}
