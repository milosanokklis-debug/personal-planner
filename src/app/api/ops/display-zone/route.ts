import { PrefsCorruptError } from "@/lib/agent/assistant";
import { json, originOk, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { saveDisplayZone } from "@/lib/ops/display-zone";
import { isZone } from "@/lib/ops/zone";

/** {timeZone}: the zone the signed-in user reads Work Mode in. Kept here only; the hub's own zone never changes. */
export async function PUT(req: Request) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { timeZone } = await readBody(req);
  if (!isZone(timeZone)) return json({ error: "invalid", field: "timeZone" }, 400);
  try {
    saveDisplayZone(getDb(), user.id, timeZone);
  } catch (e) {
    if (e instanceof PrefsCorruptError) return json({ error: "prefs-corrupt" }, 500);
    throw e;
  }
  return json({ timeZone });
}
