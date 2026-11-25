import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { opsOwnerId } from "@/lib/ops/owner";
import { runReplan } from "@/lib/ops/replan";
import { markSeen, replanSignatureOk } from "@/lib/ops/replan-trigger";

/**
 * POST /api/ops/replan {task_id, reason, event_id} from the hub (contract v2.3), signed with
 * X-Ops-Hub-Signature-256 = sha256=<HMAC-SHA256 of the raw body with REPLAN_SECRET>. No session and no Origin check:
 * the signature is the proof. Unset REPLAN_SECRET: every call is 401. Answers 202 at once; the replan runs after.
 */
const MAX_BODY = 16_384;

export async function POST(req: Request) {
  const raw = await req.text();
  if (raw.length > MAX_BODY) return json({ error: "too_large" }, 413);
  if (!replanSignatureOk(raw, req.headers.get("x-ops-hub-signature-256"), process.env.REPLAN_SECRET)) return json({ error: "unauthorized" }, 401);
  let b: { task_id?: unknown; reason?: unknown; event_id?: unknown };
  try {
    b = JSON.parse(raw);
  } catch {
    return json({ error: "bad_body" }, 422);
  }
  const taskId = typeof b?.task_id === "string" && b.task_id.length <= 200 ? b.task_id : null;
  const eventId = Number.isSafeInteger(b?.event_id) ? (b.event_id as number) : null;
  if (!taskId || eventId === null) return json({ error: "bad_body" }, 422);
  const db = getDb();
  const userId = opsOwnerId(db);
  if (!userId) return json({ error: "no_owner" }, 503);
  if (!markSeen(db, userId, eventId, taskId)) return json({ ok: true, duplicate: true }, 202);
  const reason = typeof b.reason === "string" ? b.reason : "other";
  void runReplan(db, { id: userId }, { taskId, reason })
    .then((out) => {
      // A plan was running: unmark it so the poller replans this event on its next pass.
      if (out.status === "busy") db.prepare("DELETE FROM ops_replan_seen WHERE user_id=? AND event_id=?").run(userId, eventId);
    })
    .catch((e) => console.error(`ops replan route: ${e instanceof Error ? e.message : e}`));
  return json({ ok: true }, 202);
}
