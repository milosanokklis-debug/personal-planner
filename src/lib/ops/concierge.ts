/**
 * The concierge adapter (the PC's concierge service, reached through the Cloudflare tunnel; built by pc-agents-more).
 * Contract v2 has no concierge route, so this is the planner's assumed shape (docs/web-full.md):
 *   POST <CONCIERGE_URL>/v1/message {conversation_id, message_id, text, source: "web", speech_engine?} -> 200 {reply}
 * with CF-Access-Client-Id / CF-Access-Client-Secret from CONCIERGE_ACCESS_CLIENT_ID / _SECRET when set. A repeat
 * message_id must get the same reply without acting twice. Redirects are never followed, so the token stays there.
 * Server only; the browser never calls the concierge.
 */
export type ConciergeMessage = { conversation_id: string; message_id: string; text: string; speech_engine?: string };
export type ConciergeResult = { ok: true; reply: string } | { ok: false; retry: boolean; reason: string };

const TIMEOUT_MS = 20_000;

function config(): { url: string; headers: Record<string, string> } | null {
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

export const conciergeConfigured = () => config() !== null;

export async function sendToConcierge(m: ConciergeMessage): Promise<ConciergeResult> {
  const c = config();
  if (!c) return { ok: false, retry: true, reason: "not_configured" };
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
    return { ok: false, retry: true, reason: e instanceof Error ? e.name : "network" };
  }
  // Down, an Access redirect or refusal, or a server error: keep it queued.
  if (res.status >= 500 || (res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403 || res.status === 0)
    return { ok: false, retry: true, reason: `http_${res.status}` };
  if (!res.ok) return { ok: false, retry: false, reason: `http_${res.status}` };
  const b = (await res.json().catch(() => null)) as { reply?: unknown } | null;
  if (!b || typeof b.reply !== "string") return { ok: false, retry: true, reason: "bad_reply" };
  return { ok: true, reply: b.reply.slice(0, 20_000) };
}
