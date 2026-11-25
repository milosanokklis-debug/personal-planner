import { json } from "@/lib/auth/origin";
import { getDb } from "@/lib/db";
import { opsOwnerId } from "@/lib/ops/owner";
import { markSeen, replanSignatureOk, runClaimed } from "@/lib/ops/replan-trigger";

/**
 * POST /api/ops/replan {task_id, reason, event_id} from the hub (contract v2.3), signed with
 * X-Ops-Hub-Signature-256 = sha256=<HMAC-SHA256 of the raw body with REPLAN_SECRET>. No session and no Origin check:
 * the signature is the proof. Unset REPLAN_SECRET: every call is 401. Answers 202 at once; the replan runs after.
 */
const MAX_BODY = 16_384;

/** The body as text, or null past MAX_BODY bytes (checked on Content-Length first, then while reading). */
async function readCapped(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}

export async function POST(req: Request) {
  const raw = await readCapped(req);
  if (raw === null) return json({ error: "too_large" }, 413);
  if (!replanSignatureOk(raw, req.headers.get("x-ops-hub-signature-256"), process.env.REPLAN_SECRET)) return json({ error: "unauthorized" }, 401);
  let b: { task_id?: unknown; reason?: unknown; event_id?: unknown };
  try {
    b = JSON.parse(raw);
  } catch {
    return json({ error: "bad_body" }, 422);
  }
  const taskId = typeof b?.task_id === "string" && b.task_id.length <= 200 ? b.task_id : null;
  const eventId = Number.isSafeInteger(b?.event_id) && (b.event_id as number) > 0 ? (b.event_id as number) : null;
  if (!taskId || eventId === null) return json({ error: "bad_body" }, 422);
  const db = getDb();
  const userId = opsOwnerId(db);
  if (!userId) return json({ error: "no_owner" }, 503);
  const reason = typeof b.reason === "string" ? b.reason.slice(0, 40) : "other";
  if (!markSeen(db, userId, eventId, taskId, reason)) return json({ ok: true, duplicate: true }, 202);
  // Busy or failed: the row stays pending and the poller retries it.
  void runClaimed(db, userId, eventId, taskId, reason).catch((e: unknown) => console.error(`ops replan ${eventId}: ${e instanceof Error ? e.message : e}`));
  return json({ ok: true }, 202);
}
