/**
 * The concierge adapter (the PC's concierge service, reached through the Cloudflare tunnel; built by pc-agents-more).
 * Contract v2 has no concierge route, so this is the planner's assumed shape (docs/web-full.md):
 *   POST <CONCIERGE_URL>/v1/message {conversation_id, message_id, text, source: "web", speech_engine?} -> 200 {reply}
 * with CF-Access-Client-Id / CF-Access-Client-Secret from CONCIERGE_ACCESS_CLIENT_ID / _SECRET when set. A repeat
 * message_id must get the same reply without acting twice. Redirects are never followed, so the token stays there.
 * Server only; the browser never calls the concierge.
 */
export type ConciergeMessage = { conversation_id: string; message_id: string; text: string; speech_engine?: string };
/** retry "always": the concierge is unreachable (keep it however long the PC is off); "capped": it answered oddly
 *  (refused token, garbled reply), retried for a while then failed so the queue moves on; "never": a bad request. */
export type ConciergeResult = { ok: true; reply: string } | { ok: false; retry: "always" | "capped" | "never"; reason: string };

// A reply goes through the Claude apps on the PC and can take a while.
const TIMEOUT_MS = 60_000;
const BUSY = [408, 409, 425, 429];

export function conciergeConfig(): { url: string; headers: Record<string, string> } | null {
  const raw = process.env.CONCIERGE_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const local = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !local) return null;
  } catch {
    return null;
  }
  const id = process.env.CONCIERGE_ACCESS_CLIENT_ID?.trim();
  const secret = process.env.CONCIERGE_ACCESS_CLIENT_SECRET?.trim();
  return { url: raw.replace(/\/+$/, ""), headers: id && secret ? { "CF-Access-Client-Id": id, "CF-Access-Client-Secret": secret } : {} };
}

export const conciergeConfigured = () => conciergeConfig() !== null;

export async function sendToConcierge(m: ConciergeMessage): Promise<ConciergeResult> {
  const c = conciergeConfig();
  if (!c) return { ok: false, retry: "always", reason: "not_configured" };
  let res: Response;
  try {
    res = await fetch(`${c.url}/v1/message`, {
      method: "POST",
      headers: { "content-type": "application/json", ...c.headers },
      body: JSON.stringify({ ...m, source: "web" }),
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    return { ok: false, retry: "always", reason: e instanceof Error ? e.name : "network" };
  }
  // Down (server error, the tunnel's error page) or busy: keep it queued.
  if (res.status >= 500 || BUSY.includes(res.status)) return { ok: false, retry: "always", reason: `http_${res.status}` };
  // An Access redirect or refusal: the token is wrong, which the owner fixes; retried for a while.
  if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403) return { ok: false, retry: "capped", reason: `http_${res.status}` };
  if (!res.ok) return { ok: false, retry: "never", reason: `http_${res.status}` };
  const b = (await res.json().catch(() => null)) as { reply?: unknown } | null;
  if (!b || typeof b.reply !== "string") return { ok: false, retry: "capped", reason: "bad_reply" };
  return { ok: true, reply: b.reply.slice(0, 20_000) };
}
