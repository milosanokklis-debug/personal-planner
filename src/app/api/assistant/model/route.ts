import { PrefsCorruptError, setModel } from "@/lib/agent/assistant";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const raw = await readCappedBody(req);
  if (raw instanceof Response) return raw;
  const { model } = raw;
  if (model !== "haiku" && model !== "sonnet") return json({ error: "Invalid model" }, 400);
  try {
    setModel(getDb(), user.id, model);
  } catch (e) {
    if (e instanceof PrefsCorruptError) return json({ error: "prefs-corrupt" }, 500);
    throw e;
  }
  return json({ model });
}
