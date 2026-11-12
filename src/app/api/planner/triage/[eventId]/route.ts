import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { readCappedBody } from "@/lib/planner/body";
import { getEvent, setEventClass, skipAllLikeEvent } from "@/lib/triage/actions";
import { getTriage } from "@/lib/triage/store";

type Ctx = { params: Promise<{ eventId: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { eventId } = await params;
  const db = getDb();
  const e = getEvent(db, user.id, eventId);
  if (!e) return json({ error: "not found" }, 404);
  const body = await readCappedBody(req);
  if (body instanceof Response) return body;
  const action = body.action;
  if (action === "always_required") setEventClass(db, user.id, e, "essential");
  else if (action === "skip") setEventClass(db, user.id, e, "noise");
  else if (action === "skip_all_like_this") skipAllLikeEvent(db, user.id, e);
  else return json({ error: "invalid action" }, 400);
  return json({ triage: getTriage(db, user.id, eventId) });
}
