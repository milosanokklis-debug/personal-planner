import type { Db } from "@/lib/db";
import { extractCandidates } from "@/lib/integrations/extract";
import { HttpError } from "@/lib/integrations/http";
import { upsertEmailItem } from "@/lib/integrations/store";
import { googleFetch } from "./client";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me/";
const MAX_INITIAL = 500;
const MAX_FAILS = 3;

export type GmailSyncResult = { inserted: number; updated: number; unchanged: number };

export class GmailSyncError extends Error {
  readonly failed: number;
  readonly counts: GmailSyncResult;

  constructor(failed: number, counts: GmailSyncResult, cause: unknown) {
    super(`gmail sync: ${failed} message(s) failed`, { cause });
    this.name = "GmailSyncError";
    this.failed = failed;
    this.counts = counts;
  }
}

type Ref = { id: string };
type Msg = {
  id: string;
  threadId?: string;
  snippet?: string;
  internalDate?: string;
  payload?: { headers?: { name: string; value: string }[] };
};

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

/** A 403 with a quota reason is transient (rate limited); any other 403 is a real denial. */
function isRateLimited(e: HttpError): boolean {
  try {
    const b = JSON.parse(e.body ?? "") as { error?: { status?: string; errors?: { reason?: string }[] } };
    return (
      b.error?.status === "RESOURCE_EXHAUSTED" ||
      !!b.error?.errors?.some((x) => x.reason === "rateLimitExceeded" || x.reason === "userRateLimitExceeded")
    );
  } catch {
    return false;
  }
}

async function get<T>(db: Db, userId: string, accountId: string, path: string, params: [string, string][] = []): Promise<T> {
  const url = new URL(BASE + path);
  for (const [k, v] of params) url.searchParams.append(k, v);
  let res: Response;
  try {
    res = await googleFetch(db, userId, accountId, url);
  } catch (e) {
    if (e instanceof HttpError && e.status === 403 && isRateLimited(e)) throw new HttpError(429);
    throw e;
  }
  return (await res.json()) as T;
}

function parseMeta(raw: string | null | undefined): Record<string, unknown> {
  try {
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === "object" ? v : {};
  } catch {
    return {};
  }
}

async function listRecent(db: Db, userId: string, accountId: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const params: [string, string][] = [["q", "newer_than:30d"], ["maxResults", "100"]];
    if (pageToken) params.push(["pageToken", pageToken]);
    const r = await get<{ messages?: Ref[]; nextPageToken?: string }>(db, userId, accountId, "messages", params);
    for (const m of r.messages ?? []) ids.push(m.id);
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < MAX_INITIAL);
  return ids.slice(0, MAX_INITIAL);
}

async function listHistory(db: Db, userId: string, accountId: string, startId: string): Promise<{ ids: string[]; historyId?: string }> {
  const ids: string[] = [];
  let historyId: string | undefined;
  let pageToken: string | undefined;
  do {
    const params: [string, string][] = [["startHistoryId", startId], ["historyTypes", "messageAdded"]];
    if (pageToken) params.push(["pageToken", pageToken]);
    const r = await get<{
      history?: { messagesAdded?: { message: Ref }[] }[];
      nextPageToken?: string;
      historyId?: string;
    }>(db, userId, accountId, "history", params);
    for (const h of r.history ?? []) for (const a of h.messagesAdded ?? []) ids.push(a.message.id);
    historyId = r.historyId ?? historyId;
    pageToken = r.nextPageToken;
  } while (pageToken);
  return { ids, historyId };
}

export async function syncGmail(
  db: Db,
  userId: string,
  accountId: string,
  opts: { now?: Date } = {},
): Promise<GmailSyncResult> {
  const now = opts.now ?? new Date();
  const acct = db
    .prepare("SELECT account_email, meta FROM linked_accounts WHERE id = ? AND user_id = ?")
    .get(accountId, userId) as { account_email: string | null; meta: string | null } | undefined;
  const email = acct?.account_email ?? "";
  const meta = parseMeta(acct?.meta);

  const startId = meta.historyId;
  let ids: string[] | null = null;
  let newHistoryId: string | undefined;
  if (typeof startId === "string" && startId) {
    try {
      const h = await listHistory(db, userId, accountId, startId);
      ids = h.ids;
      newHistoryId = h.historyId;
    } catch (e) {
      if (!(e instanceof HttpError && e.status === 404)) throw e;
    }
  }
  if (ids === null) {
    // Read the profile first so messages arriving during the listing are not skipped next time.
    newHistoryId = (await get<{ historyId?: string }>(db, userId, accountId, "profile")).historyId;
    ids = await listRecent(db, userId, accountId);
  } else if (!newHistoryId) {
    newHistoryId = (await get<{ historyId?: string }>(db, userId, accountId, "profile")).historyId;
  }

  const stored = db.prepare("SELECT 1 FROM email_items WHERE user_id = ? AND linked_account_id = ? AND message_id = ?");
  const counts: GmailSyncResult = { inserted: 0, updated: 0, unchanged: 0 };
  let failed = 0;
  let lastError: unknown;
  const failures: Record<string, number> = { ...(meta.failedMessages as Record<string, number> | undefined) };
  for (const id of ids) {
    if (stored.get(userId, accountId, id)) continue;
    if ((failures[id] ?? 0) >= MAX_FAILS) continue;
    let m: Msg;
    try {
      m = await get<Msg>(db, userId, accountId, `messages/${encodeURIComponent(id)}`, [
        ["format", "metadata"],
        ["metadataHeaders", "From"],
        ["metadataHeaders", "Subject"],
        ["metadataHeaders", "Date"],
      ]);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      if (e.status === 404) continue;
      // Only permanent 4xx errors count toward the cap; 408/429/5xx are transient and retried.
      // A 401 that survives googleFetch's forced token refresh is an account auth problem, not a bad message,
      // so it is transient too: never counted, never skipped.
      const permanent = e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 408 && e.status !== 429;
      const n = permanent ? (failures[id] ?? 0) + 1 : 0;
      if (permanent) failures[id] = n;
      // After MAX_FAILS consecutive failing runs, give up on this message so the cursor can advance.
      if (!(permanent && n >= MAX_FAILS)) {
        failed++;
        lastError = e;
      }
      continue;
    }
    const hdr = (n: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === n.toLowerCase())?.value ?? null;
    const ms = Number(m.internalDate);
    const received = Number.isFinite(ms) ? new Date(ms) : null;
    const subject = hdr("Subject");
    const snippet = decodeEntities(m.snippet ?? "");
    const r = upsertEmailItem(db, userId, {
      linkedAccountId: accountId,
      messageId: m.id,
      threadId: m.threadId ?? null,
      sender: hdr("From"),
      subject,
      receivedAt: received ? received.toISOString() : null,
      snippet,
      extracted: JSON.stringify(extractCandidates(`${subject ?? ""} ${snippet}`, received ?? now)),
      linkUrl: `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${m.id}`,
    });
    counts[r]++;
    delete failures[m.id];
  }
  const idSet = new Set(ids);
  for (const k of Object.keys(failures)) if (!idSet.has(k)) delete failures[k];
  const nextMeta: Record<string, unknown> = { ...meta, failedMessages: failures };
  // Advance the cursor only when every message was handled; a failed message is retried on the next run.
  if (newHistoryId && failed === 0) nextMeta.historyId = newHistoryId;
  db.prepare("UPDATE linked_accounts SET meta = ? WHERE id = ? AND user_id = ?").run(JSON.stringify(nextMeta), accountId, userId);
  if (failed > 0) throw new GmailSyncError(failed, counts, lastError);
  return counts;
}
