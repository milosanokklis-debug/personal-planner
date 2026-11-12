import type { Db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { removeAcademicPeriod, removeMissing } from "@/lib/integrations/store";

/** Unlink one of the user's accounts and delete everything synced from it. False if it is not theirs. */
export async function unlinkAccount(db: Db, userId: string, accountId: string): Promise<boolean> {
  const row = db
    .prepare("SELECT provider,access_token_enc,refresh_token_enc FROM linked_accounts WHERE id=? AND user_id=?")
    .get(accountId, userId) as { provider: string; access_token_enc: string | null; refresh_token_enc: string | null } | undefined;
  if (!row) return false;

  if (row.provider === "google") {
    try {
      const enc = row.refresh_token_enc ?? row.access_token_enc;
      if (enc) {
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: decrypt(enc) }),
        });
      }
    } catch {
      // best effort
    }
  }

  db.transaction(() => {
    for (const { source } of db.prepare("SELECT DISTINCT source FROM events WHERE user_id=? AND substr(external_id,1,?)=?").all(
      userId,
      accountId.length + 1,
      `${accountId}:`,
    ) as { source: string }[])
      removeMissing(db, userId, source, `${accountId}:`, []);
    for (const p of db
      .prepare("SELECT source,external_id FROM academic_periods WHERE user_id=? AND linked_account_id=?")
      .all(userId, accountId) as { source: string; external_id: string }[])
      removeAcademicPeriod(db, userId, p.source, p.external_id);
    db.prepare("DELETE FROM linked_accounts WHERE id=? AND user_id=?").run(accountId, userId);
  })();
  return true;
}
