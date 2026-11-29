import { createHash } from "node:crypto";
import type { ConciergeFile } from "@/lib/attachments/store";
import { engineFor } from "./engine";
import type { Lane } from "./lane";

/**
 * The concierge adapter (the PC's concierge service, reached through the Cloudflare tunnel).
 * The route is the one the concierge serves (ops-pc-agents src/concierge/server.ts, docs/web-full.md):
 *   POST <CONCIERGE_URL>/message {conversation_id, message_id, text, source: "web", speech_engine?, attachments?}
 *     -> 200 {reply, attach?: [{attachment_id, job_id}]}
 * attachments: [{id, name, mime, size, data?}], data (base64) for images only (store.ts conciergeFiles).
 * with CF-Access-Client-Id / CF-Access-Client-Secret from CONCIERGE_ACCESS_CLIENT_ID / _SECRET when set.
 * A Work mode thread passes its lane: it goes in the body as `lane`, and the work lane uses WORK_CONCIERGE_URL with
 * its own WORK_CONCIERGE_ACCESS_CLIENT_ID / _SECRET when that URL is set and valid (never the default token), else the default.
 * A repeated message_id gets the stored reply (the concierge dedupes on it). Redirects are never followed, so the token stays there.
 * Server only; the browser never calls the concierge.
 */
export type ConciergeMessage = { conversation_id: string; message_id: string; text: string; speech_engine?: string; attachments?: ConciergeFile[] };
/** retry "always": the concierge is unreachable (keep it however long the PC is off); "capped": it answered oddly
 *  (refused token, garbled reply), retried for a while then failed so the queue moves on; "never": a bad request. */
export type ConciergeResult = { ok: true; reply: string; attach?: unknown } | { ok: false; retry: "always" | "capped" | "never"; reason: string };

// A reply goes through the Claude apps on the PC and can take a while.
const TIMEOUT_MS = 60_000;
const BUSY = [408, 409, 425, 429];
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;

const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * The conversation id as sent to the concierge, which accepts only CONVERSATION_ID. Ids that fit pass unchanged
 * ("personal", "owner…"); others ("work:<owner>/<repo>") become a readable slug plus a sha256 prefix of the whole id,
 * so "a-b/c" and "a/b-c" stay apart. The stored id is never changed (threads are listed by it).
 */
export function conciergeConversationId(id: string): string {
  if (CONVERSATION_ID.test(id)) return id;
  const slug = id.replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  const hash = createHash("sha256").update(id).digest("hex").slice(0, 23);
  return slug ? `${slug}-${hash}` : hash;
}

type ConciergeConfig = { url: string; headers: Record<string, string> };

/** `<prefix>_URL` (https, or http on localhost) with that prefix's own Access token only. */
function readConfig(prefix: string): ConciergeConfig | null {
  const raw = process.env[`${prefix}_URL`]?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !local) return null;
  } catch {
    return null;
  }
  const id = process.env[`${prefix}_ACCESS_CLIENT_ID`]?.trim();
  const secret = process.env[`${prefix}_ACCESS_CLIENT_SECRET`]?.trim();
  return { url: raw.replace(/\/+$/, ""), headers: id && secret ? { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret } : {} };
}

/** The lane's own concierge when it has one configured, else the default (CONCIERGE_URL). No lane: the default. */
export function conciergeConfig(lane?: Lane): ConciergeConfig | null {
  const prefix = lane ? engineFor(lane).conciergeEnv : "CONCIERGE";
  return (prefix !== "CONCIERGE" ? readConfig(prefix) : null) ?? readConfig("CONCIERGE");
}

export const conciergeConfigured = (lane?: Lane) => conciergeConfig(lane) !== null;

export async function sendToConcierge(m: ConciergeMessage, lane?: Lane): Promise<ConciergeResult> {
  const c = conciergeConfig(lane);
  if (!c) return { ok: false, retry: "always", reason: "not_configured" };
  let res: Response;
  try {
    res = await fetch(`${c.url}/message`, {
      method: "POST",
      headers: { "content-type": "application/json", ...c.headers },
      body: JSON.stringify({ ...m, source: "web", ...(lane ? { lane } : {}) }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, retry: "always", reason: e instanceof Error ? e.name : "network" };
  }
  // The concierge itself answered 502 {error} (e.g. model_failed: its model call failed): retried for a while, with that reason.
  if (res.status === 502) {
    const e = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;
    if (typeof e === "string" && ERROR_CODE.test(e)) return { ok: false, retry: "capped", reason: e };
  }
  // Down (server error, the tunnel's error page) or busy: keep it queued.
  if (res.status >= 500 || BUSY.includes(res.status)) return { ok: false, retry: "always", reason: `http_${res.status}` };
  // An Access redirect or refusal: the token is wrong, which the owner fixes; retried for a while.
  if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403) return { ok: false, retry: "capped", reason: `http_${res.status}` };
  if (!res.ok) return { ok: false, retry: "never", reason: `http_${res.status}` };
  const b = (await res.json().catch(() => null)) as { reply?: unknown; attach?: unknown } | null;
  if (!b || typeof b.reply !== "string") return { ok: false, retry: "capped", reason: "bad_reply" };
  // attach is checked by the caller (store.ts linkJobs) against the owner's own files.
  return { ok: true, reply: b.reply.slice(0, 20_000), ...(b.attach !== undefined ? { attach: b.attach } : {}) };
}
