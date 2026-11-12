import { PrefsCorruptError, setModel } from "@/lib/agent/assistant";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { model } = await readBody(req);
  if (model !== "haiku" && model !== "sonnet") return json({ error: "Invalid model" }, 400);
  try {
    setModel(getDb(), user.id, model);
  } catch (e) {
    if (e instanceof PrefsCorruptError) return json({ error: "prefs-corrupt" }, 500);
    throw e;
  }
  return json({ model });
}
