import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { MAX_SPEAK, speak } from "@/lib/ops/speak";
import { speechEngineOf } from "@/lib/ops/settings";

/** Body {text}: the concierge's audio for it, or 503 speech_unavailable (the browser then speaks it itself). */
export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const b = await readBody(req);
  const text = typeof b.text === "string" ? b.text.trim() : "";
  if (!text || text.length > MAX_SPEAK) return json({ error: "text must be 1 to 4000 characters" }, 400);
  const out = await speak(text, speechEngineOf(getDb(), user.id));
  if (!out) return json({ error: "speech_unavailable" }, 503);
  return new Response(out.audio, { headers: { "content-type": out.type, "cache-control": "no-store" } });
}
