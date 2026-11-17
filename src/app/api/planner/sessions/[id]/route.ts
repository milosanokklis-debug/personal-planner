import { getDb } from "@/lib/db";
import { requireApiUser } from "@/lib/auth/session";
import { json, originOk } from "@/lib/auth/origin";
import { readCappedBody } from "@/lib/planner/body";
import { applyDelete, applyEdit, purgeUserBlock, type Edited } from "@/lib/planner/edit";
import { writePlannedSessions } from "@/lib/integrations";
import { scheduleReplan } from "@/lib/triage/replan";
import { isPushable } from "@/lib/integrations/google/planner-calendar";
import { parseRange } from "../../_time";

type Ctx = { params: Promise<{ id: string }> };

/** After a successful edit: replan the affected days and refresh the Planner calendar (never a source calendar). */
async function after(user: { id: string; email: string }, r: Edited): Promise<boolean> {
  scheduleReplan(user, r.days);
  try {
    const m = getDb().prepare("SELECT category, source, status, external_event_id FROM planned_sessions WHERE id = ? AND user_id = ?").get(r.id, user.id) as
      | { category: string | null; source: string; status: string; external_event_id: string | null }
      | undefined;
    // a skipped row that already has a Google event is still written so the event is deleted
    if (!m || !(isPushable(m) || (m.status === "skipped" && m.external_event_id))) return true;
    const res = await writePlannedSessions(user, [r.row], {
      db: getDb(),
      sweep: { from: r.prev.start, to: r.prev.end },
    });
    if (res?.status === "error") {
      console.error("planner calendar write failed after session edit", res.errors);
      return false;
    }
    return true;
  } catch (err) {
    // the edit is saved; the next planner run retries the calendar write
    console.error("planner calendar write failed after session edit", err);
    return false;
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const b = await readCappedBody(req); // malformed JSON reads as {} and fails the range check below with 400
  if (b instanceof Response) return b;
  const range = parseRange(b.start, b.end);
  if (!range) return json({ error: "invalid-times" }, 400);
  if (range.a < Date.now()) return json({ error: "past-times" }, 400);
  let title: string | undefined;
  if (b.title !== undefined) {
    title = typeof b.title === "string" ? b.title.trim() : "";
    if (title.length < 1 || title.length > 120) return json({ error: "invalid-title" }, 400);
  }
  const r = applyEdit(getDb(), user.id, id, { start: new Date(range.a).toISOString(), end: new Date(range.z).toISOString(), title });
  if (r === "conflict") return json({ error: "not-editable" }, 409);
  if (!r) return json({ error: "not-found" }, 404);
  await after(user, r);
  return json({ id });
}

export async function DELETE(req: Request, ctx: Ctx) {
  if (!originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const { id } = await ctx.params;
  const db = getDb();
  const wasUser = (db.prepare("SELECT source FROM planned_sessions WHERE id = ? AND user_id = ?").get(id, user.id) as { source: string } | undefined)?.source === "user";
  const r = applyDelete(db, user.id, id);
  if (r === "conflict") return json({ error: "not-deletable" }, 409);
  if (!r) return json({ error: "not-found" }, 404);
  const ok = await after(user, r); // logs (not throws) a failed calendar write
  // purge only after a successful write: a failed one keeps the skipped tombstone so a later write retries the Google delete
  if (wasUser && ok) purgeUserBlock(db, user.id, id);
  return json({ ok: true });
}
