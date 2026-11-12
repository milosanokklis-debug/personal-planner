import type { Db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { getGrant, setGrantStatus, updateGrantTokens } from "@/lib/documents/store";

const STORED_DECRYPT_MESSAGES = new Set(["unrecognised token format", "token decryption failed"]);
const isStoredDecryptError = (e: unknown) => e instanceof Error && STORED_DECRYPT_MESSAGES.has(e.message);

export type DocsTokenResult = { ok: true; token: string; expiresAt: string } | { ok: false; reason: string };

/** A drive.file access token for the user's grant, refreshed within 60 s of expiry. Never throws. */
export async function getDocsAccessToken(db: Db, userId: string, linkedAccountId: string, opts: { force?: boolean } = {}): Promise<DocsTokenResult> {
  try {
    const g = getGrant(db, userId, linkedAccountId);
    if (!g) return { ok: false, reason: "no_grant" };
    if (g.status === "reauth") return { ok: false, reason: "reauth" };
    const exp = g.expires_at ? Date.parse(g.expires_at) : 0;
    if (!opts.force && g.access_token_enc && exp > Date.now() + 60_000) {
      try {
        return { ok: true, token: decrypt(g.access_token_enc), expiresAt: g.expires_at! };
      } catch (e) {
        if (!isStoredDecryptError(e)) throw e;
        setGrantStatus(db, userId, g.id, "reauth");
        return { ok: false, reason: "reauth" };
      }
    }
    if (!g.refresh_token_enc) {
      setGrantStatus(db, userId, g.id, "reauth");
      return { ok: false, reason: "reauth" };
    }
    let refreshToken: string;
    try {
      refreshToken = decrypt(g.refresh_token_enc);
    } catch (e) {
      if (!isStoredDecryptError(e)) throw e;
      setGrantStatus(db, userId, g.id, "reauth");
      return { ok: false, reason: "reauth" };
    }
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; refresh_token?: string; error?: string };
    if (body.error === "invalid_grant") {
      setGrantStatus(db, userId, g.id, "reauth");
      return { ok: false, reason: "reauth" };
    }
    if (!res.ok || !body.access_token) return { ok: false, reason: body.error ?? `http_${res.status}` };
    const expiresAt = new Date(Date.now() + (body.expires_in ?? 3600) * 1000).toISOString();
    updateGrantTokens(db, userId, g.id, {
      accessTokenEnc: encrypt(body.access_token),
      refreshTokenEnc: body.refresh_token ? encrypt(body.refresh_token) : null,
      expiresAt,
    });
    return { ok: true, token: body.access_token, expiresAt };
  } catch {
    return { ok: false, reason: "refresh_failed" };
  }
}
