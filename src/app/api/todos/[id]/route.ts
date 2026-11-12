import { originOk, json, readBody } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { setDone } from "@/lib/todos";
import { logTask } from "@/lib/todos/store";
import { dbError } from "../errors";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await params;
  const body = await readBody(req);
  if (typeof body.done !== "boolean") return json({ error: "done must be a boolean" }, 400);
  const done: boolean = body.done;
  const given = body.actual_min;
  if (given !== undefined && !(typeof given === "number" && Number.isInteger(given) && given > 0)) {
    return json({ error: "actual_min must be a positive integer" }, 400);
  }
  const db = getDb();
  let out;
  try {
    const before = db.prepare("SELECT done_at, estimate_min, area FROM todos WHERE id=? AND user_id=?").get(id, user.id) as
      | { done_at: string | null; estimate_min: number | null; area: string | null }
      | undefined;
    out = db.transaction(() => {
    const res = setDone(db, user.id, id, done);
    // Completing logs estimate vs actual once: the body's actual_min, else the minutes of its done sessions.
    if (res && done && before && !before.done_at && before.estimate_min) {
      const sessions = (db.prepare(
        `SELECT COALESCE(SUM(ROUND((julianday("end") - julianday("start")) * 1440)), 0) AS m FROM planned_sessions WHERE user_id=? AND todo_id=? AND status='done'`,
      ).get(user.id, id) as { m: number }).m;
      const actual = given ?? sessions;
      if (actual > 0) logTask(db, user.id, id, before.area ?? "other", before.estimate_min, actual);
    }
    return res;
    })();
  } catch (e) {
    return dbError(e);
  }
  return out ? json(out) : json({ error: "not found" }, 404);
}
