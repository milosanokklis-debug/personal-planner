// Todo links are attached by code from sync data, never from agent output. Only http(s) survives.

const httpUrl = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (!/^https?:\/\//i.test(s) || s.length > 2000) return null;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? s : null;
  } catch {
    return null;
  }
};

/** Calendar/Canvas link from an event's raw JSON (htmlLink or html_url). */
export function eventLink(raw: string | null): string | null {
  if (!raw) return null;
  try {
    const o = JSON.parse(raw) as unknown;
    if (typeof o !== "object" || o === null) return null;
    const r = o as Record<string, unknown>;
    return httpUrl(r.htmlLink) ?? httpUrl(r.html_url);
  } catch {
    return null;
  }
}

/** Gmail web link for a message of a linked account. */
export function emailLink(accountEmail: string | null, messageId: string | null): string | null {
  if (!accountEmail || !messageId) return null;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(accountEmail)}#all/${encodeURIComponent(messageId)}`;
}
