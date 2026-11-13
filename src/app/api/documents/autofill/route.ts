import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { runAutofillIfDue } from "@/lib/documents/autofill";
import { createDocAgent } from "@/lib/documents/agent";
import { listDocuments, listReview } from "@/lib/documents/store";

const FORCE_GAP_MS = 30_000;
const lastForced = new Map<string, number>();

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const db = getDb();
  const now = new Date();
  const force = body.force === true;
  for (const [id, t] of lastForced) if (now.getTime() - t >= FORCE_GAP_MS) lastForced.delete(id);
  if (force) {
    const last = lastForced.get(user.id);
    if (last !== undefined && now.getTime() - last < FORCE_GAP_MS) return json({ error: "too many requests" }, 429);
    lastForced.set(user.id, now.getTime());
  }
  try {
    const r = await runAutofillIfDue(db, user.id, now, { agent: createDocAgent(), force });
    if (r.ran && r.ok === false) return json({ error: "autofill failed" }, 502);
    const doc = listDocuments(db, user.id).find((d) => d.kind === "autofill");
    const items = doc ? listReview(db, user.id, doc.id).filter((i) => i.change !== "same" && i.change !== "removed").length : 0;
    return json({ ok: true, items });
  } catch {
    return json({ error: "autofill failed" }, 500);
  }
}
