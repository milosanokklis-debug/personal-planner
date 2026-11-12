import type { Db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";

export type TokenResult = { ok: true; token: string } | { ok: false; reason: string; kind?: "decrypt" };

type Row = { access_token_enc: string | null; refresh_token_enc: string | null; expires_at: string | null };

function fail(db: Db, userId: string, accountId: string, status: string, reason: string): Extract<TokenResult, { ok: false }> {
  db.prepare("UPDATE linked_accounts SET status=?, last_error=?, updated_at=? WHERE id=? AND user_id=?").run(
    status,
    reason,
    new Date().toISOString(),
    accountId,
    userId,
  );
  return { ok: false, reason };
}

const DECRYPT_REASON = "stored credentials could not be decrypted; reconnect this account";
class StoredDecryptError extends Error {}
// Messages thrown by decrypt() for a bad stored token; any other error (e.g. a missing TOKEN_ENCRYPTION_KEY) is rethrown.
const STORED_DECRYPT_MESSAGES = new Set(["unrecognised token format", "token decryption failed"]);
function open(enc: string): string {
  try {
    return decrypt(enc);
  } catch (e) {
    if (e instanceof Error && STORED_DECRYPT_MESSAGES.has(e.message)) throw new StoredDecryptError();
    throw e;
  }
}

/** A usable access token for the user's Google account, refreshing it when it expires within 60 s. Never throws. */
export async function getAccessToken(db: Db, userId: string, accountId: string): Promise<TokenResult> {
  const row = db
    .prepare("SELECT access_token_enc,refresh_token_enc,expires_at FROM linked_accounts WHERE id=? AND user_id=? AND provider='google'")
    .get(accountId, userId) as Row | undefined;
  if (!row) return { ok: false, reason: "not_found" };
  try {
    const exp = row.expires_at ? Date.parse(row.expires_at) : 0;
    if (row.access_token_enc && exp > Date.now() + 60_000) return { ok: true, token: open(row.access_token_enc) };
    if (!row.refresh_token_enc) return fail(db, userId, accountId, "reauth", "no_refresh_token");
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: open(row.refresh_token_enc),
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string };
    if (body.error === "invalid_grant") return fail(db, userId, accountId, "reauth", "invalid_grant");
    if (!res.ok || !body.access_token) return { ok: false, reason: body.error ?? `http_${res.status}` };
    db.prepare(
      "UPDATE linked_accounts SET access_token_enc=?, refresh_token_enc=COALESCE(?, refresh_token_enc), expires_at=?, status='active', last_error=NULL, updated_at=? WHERE id=? AND user_id=?",
    ).run(
      encrypt(body.access_token),
      body.refresh_token ? encrypt(body.refresh_token) : null,
      new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString(),
      new Date().toISOString(),
      accountId,
      userId,
    );
    return { ok: true, token: body.access_token };
  } catch (e) {
    if (e instanceof StoredDecryptError) {
      return { ...fail(db, userId, accountId, "reauth", DECRYPT_REASON), kind: "decrypt" };
    }
    return { ok: false, reason: "refresh_failed" };
  }
}
