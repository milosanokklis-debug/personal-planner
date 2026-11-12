import { json } from "@/lib/auth/origin";

export const MAX_BODY = 16 * 1024;

/** Read a JSON object body, capped at 16 KB. Returns a 413 Response when too large; {} when malformed. */
export async function readCappedBody(req: Request): Promise<Record<string, unknown> | Response> {
  const declared = Number(req.headers.get("content-length"));
  if (declared > MAX_BODY) return json({ error: "too-large" }, 413);
  let text: string;
  try {
    text = await req.text();
  } catch {
    return {};
  }
  if (new TextEncoder().encode(text).length > MAX_BODY) return json({ error: "too-large" }, 413);
  try {
    const b = JSON.parse(text);
    return b && typeof b === "object" && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
