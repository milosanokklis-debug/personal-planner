import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { runAutofillIfDue } from "@/lib/documents/autofill";
import { createDocAgent } from "@/lib/documents/agent";
import { listDocuments, listReview } from "@/lib/documents/store";

export async function POST(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const body = await readBody(req);
  const db = getDb();
  try {
    await runAutofillIfDue(db, user.id, new Date(), { agent: createDocAgent(), force: body.force === true });
    const doc = listDocuments(db, user.id).find((d) => d.kind === "autofill");
    const items = doc ? listReview(db, user.id, doc.id).filter((i) => i.change !== "same" && i.change !== "removed").length : 0;
    return json({ ok: true, items });
  } catch {
    return json({ error: "autofill failed" }, 500);
  }
}
