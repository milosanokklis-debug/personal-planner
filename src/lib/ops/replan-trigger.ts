import { createHmac, timingSafeEqual } from "node:crypto";
import type { Db } from "@/lib/db";
import { withHub } from "./hub";
import { getState, opsOwnerId, setState } from "./owner";
import { runReplan } from "./replan";

/**
 * How the hub asks for a replan (contract v2.3). Main path: the poller reads GET /v1/events?type=replan.requested
 * since the stored cursor (the planner is on localhost, so the hub cannot reach it). Optional push: the hub POSTs
 * {task_id, reason, event_id} to /api/ops/replan, signed with REPLAN_SECRET. Both mark the event id seen first, so one
 * hub event is replanned once. The first poll only stores the newest event id: old requests are not replayed.
 */
const TYPE = "replan.requested";
const CURSOR = "replan_events_cursor";
const PAGE = 1000;

/** Constant-time check of `sha256=<hex HMAC-SHA256 of the raw body>`; false when the secret is unset or empty. */
export function replanSignatureOk(raw: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  const got = Buffer.from(m[1], "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Records the event as handled; false when it already was. */
export function markSeen(db: Db, userId: string, eventId: number, taskId: string): boolean {
  return db.prepare("INSERT OR IGNORE INTO ops_replan_seen(user_id,event_id,task_id) VALUES(?,?,?)").run(userId, eventId, taskId).changes === 1;
}

/** One poll of the hub's replan requests. Never throws for hub errors. */
export async function pollReplanRequests(db: Db): Promise<{ replanned: string[] }> {
  const replanned: string[] = [];
  const userId = opsOwnerId(db);
  if (!userId) return { replanned };
  const cursor = getState(db, userId, CURSOR);
  let since = cursor === null ? 0 : Number(cursor);
  for (;;) {
    const r = await withHub((c) => c.listEvents({ since: String(since), type: TYPE }));
    if (!r.ok) {
      console.error(`ops replan poll: hub ${r.reason}`);
      break;
    }
    const events = r.value.filter((e) => e.id > since).sort((a, b) => a.id - b.id);
    for (const e of events) {
      // A v1 hub ignores the type filter, so check it here too.
      if (cursor !== null && e.type === TYPE) {
        const taskId = typeof e.data?.task_id === "string" ? e.data.task_id : e.subject_id;
        const reason = typeof e.data?.reason === "string" ? e.data.reason : "other";
        if (taskId && markSeen(db, userId, e.id, taskId)) {
          const out = await runReplan(db, { id: userId }, { taskId, reason });
          if (out.status === "busy") {
            // A plan is running: try this one again next poll.
            db.prepare("DELETE FROM ops_replan_seen WHERE user_id=? AND event_id=?").run(userId, e.id);
            setState(db, userId, CURSOR, String(since));
            return { replanned };
          }
          replanned.push(taskId);
        }
      }
      since = e.id;
    }
    setState(db, userId, CURSOR, String(since));
    if (r.value.length < PAGE) break;
  }
  return { replanned };
}
