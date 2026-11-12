import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { DECRYPT_REASON, DecryptError } from "@/lib/integrations/errors";
import { assertPublicUrl, fetchUserUrl, HttpError, type LookupFn } from "@/lib/integrations/http";
import { parseIcs } from "@/lib/integrations/ics";
import { removeMissing, upsertSyncedEvent, type SyncedEvent } from "@/lib/integrations/store";

export type SyncResult = { status: "ok" | "error"; added: number; updated: number; removed: number; error?: string };
export type SyncOpts = { now?: Date; lookup?: LookupFn };

export const DAY = 86_400_000;

export const syncWindow = (now: Date) => ({
  from: new Date(now.getTime() - 30 * DAY).toISOString(),
  to: new Date(now.getTime() + 365 * DAY).toISOString(),
});

export function insertAccount(
  db: Db,
  userId: string,
  provider: "canvas" | "ics",
  meta: Record<string, unknown>,
  tokenEnc: string | null = null,
): string {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO linked_accounts(id,user_id,provider,external_id,access_token_enc,meta,status) VALUES(?,?,?,?,?,?, 'active')",
  ).run(id, userId, provider, id, tokenEnc, JSON.stringify(meta));
  return id;
}

// Messages thrown by decrypt() for a bad stored token; anything else (e.g. a missing key) is rethrown.
const STORED_DECRYPT_MESSAGES = new Set(["unrecognised token format", "token decryption failed"]);
const DECRYPT_MSG = DECRYPT_REASON;
const dec = (v: string) => {
  try {
    return decrypt(v);
  } catch (e) {
    if (e instanceof Error && STORED_DECRYPT_MESSAGES.has(e.message)) throw new DecryptError(DECRYPT_MSG);
    throw e;
  }
};

export type AccountRow = { meta: Record<string, unknown>; token: string | null };

export function loadAccount(db: Db, userId: string, id: string, provider: "canvas" | "ics"): AccountRow | null {
  const r = db
    .prepare("SELECT meta, access_token_enc FROM linked_accounts WHERE id=? AND user_id=? AND provider=?")
    .get(id, userId, provider) as { meta: string; access_token_enc: string | null } | undefined;
  if (!r) return null;
  return { meta: JSON.parse(r.meta) as Record<string, unknown>, token: r.access_token_enc ? dec(r.access_token_enc) : null };
}

export const metaUrl = (m: Record<string, unknown>, key = "urlEnc"): string | null =>
  typeof m[key] === "string" ? dec(m[key] as string) : null;

export const hostOf = (url: string) => new URL(url).host;

function safeMessage(e: unknown, secrets: string[]): string {
  if (e instanceof DecryptError) return DECRYPT_MSG;
  let m = e instanceof HttpError ? `HTTP ${e.status}` : e instanceof Error ? e.message : "Sync failed";
  for (const s of secrets) if (s) m = m.split(s).join("[redacted]");
  return m.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]").slice(0, 200) || "Sync failed";
}

/** Run a sync body, record outcome on the account row, never throw. */
export async function runAccountSync(
  db: Db,
  userId: string,
  id: string,
  body: () => Promise<{ added: number; updated: number; removed: number }>,
  secrets: () => string[] = () => [],
): Promise<SyncResult> {
  let res: SyncResult;
  let reauth = false;
  try {
    res = { status: "ok", ...(await body()) };
  } catch (e) {
    reauth = e instanceof DecryptError || (e instanceof HttpError && e.status === 401);
    let error: string;
    try {
      error = safeMessage(e, secrets());
    } catch {
      error = "Sync failed";
    }
    res = { status: "error", added: 0, updated: 0, removed: 0, error };
  }
  try {
    if (res.status === "ok")
      db.prepare("UPDATE linked_accounts SET last_sync_at=?, last_error=NULL, status=CASE WHEN status='reauth' THEN 'active' ELSE status END WHERE id=? AND user_id=?")
        .run(new Date().toISOString(), id, userId);
    else
      db.prepare("UPDATE linked_accounts SET last_error=?, status=CASE WHEN ? THEN 'reauth' ELSE status END WHERE id=? AND user_id=?")
        .run(res.error, reauth ? 1 : 0, id, userId);
  } catch {
    // never throw
  }
  return res;
}

/** Upsert events, drop this account's others. */
export function applyEvents(db: Db, userId: string, source: string, id: string, evs: SyncedEvent[]) {
  const out = { added: 0, updated: 0, removed: 0 };
  db.transaction(() => {
    for (const e of evs) {
      const r = upsertSyncedEvent(db, userId, e);
      if (r === "inserted") out.added++;
      else if (r === "updated") out.updated++;
    }
    out.removed = removeMissing(db, userId, source, `${id}:`, evs.map((e) => e.externalId));
  })();
  return out;
}

export async function addIcsAccount(
  db: Db,
  userId: string,
  input: { url: string; label?: string; lookup?: LookupFn },
): Promise<{ id: string }> {
  const url = (await assertPublicUrl(input.url, input.lookup)).toString();
  const id = insertAccount(db, userId, "ics", { urlEnc: encrypt(url), host: hostOf(url), label: input.label ?? null });
  return { id };
}

export async function syncIcs(db: Db, userId: string, id: string, opts: SyncOpts = {}): Promise<SyncResult> {
  let url: string | null = null;
  return runAccountSync(
    db,
    userId,
    id,
    async () => {
      const acct = loadAccount(db, userId, id, "ics");
      if (!acct || acct.meta.kind === "academic") throw new Error("Account not found");
      url = metaUrl(acct.meta);
      if (!url) throw new Error("Missing feed URL");
      const text = await fetchUserUrl(url, { lookup: opts.lookup });
      const evs = parseIcs(text, syncWindow(opts.now ?? new Date())).map((e): SyncedEvent => ({
        source: "ics",
        externalId: `${id}:${e.externalId}`,
        kind: "event",
        title: e.title,
        start: e.start,
        end: e.end,
        allDay: e.allDay,
        location: e.location,
        description: e.description,
        raw: JSON.stringify({ ...e.raw, html_url: e.url ?? undefined }),
      }));
      return applyEvents(db, userId, "ics", id, evs);
    },
    () => [url ?? ""],
  );
}
