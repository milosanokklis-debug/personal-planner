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
const MAX_PAGES = 5;

/** Constant-time check of `sha256=<hex HMAC-SHA256 of the raw body>`; false when the secret is unset or empty. */
export function replanSignatureOk(raw: string, header: string | null, secret: string | undefined): boolean {
  if (!secret || !header) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(header.trim());
  if (!m) return false;
  const want = createHmac("sha256", secret).update(raw).digest();
  const got = Buffer.from(m[1], "hex");
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Claims a hub event for one replan: false when it was already claimed (by the route or an earlier poll). */
export function markSeen(db: Db, userId: string, eventId: number, taskId: string, reason = "other"): boolean {
  return db.prepare("INSERT OR IGNORE INTO ops_replan_seen(user_id,event_id,task_id,reason) VALUES(?,?,?,?)").run(userId, eventId, taskId, reason).changes === 1;
}

/** A request still failing after this long is given up, so it cannot hold the queue for ever. */
const GIVE_UP_MS = 24 * 3600_000;

/**
 * Runs a claimed replan. Done when it ran; pending (retried next poll) when the plan was busy, the hub or Google
 * failed, or it threw. A request pending for over a day is marked done (given up) on its next failure.
 */
export async function runClaimed(db: Db, userId: string, eventId: number, taskId: string, reason: string): Promise<"done" | "pending"> {
  let failure: string | null = null;
  try {
    const out = await runReplan(db, { id: userId }, { taskId, reason });
    if (out.status !== "ok") failure = out.status === "hub" ? `hub ${out.failure.reason}` : out.status === "error" ? out.error : out.status;
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const done = () => db.prepare("UPDATE ops_replan_seen SET state='done' WHERE user_id=? AND event_id=?").run(userId, eventId);
  if (!failure) {
    done();
    return "done";
  }
  const row = db.prepare("SELECT at FROM ops_replan_seen WHERE user_id=? AND event_id=?").get(userId, eventId) as { at: string } | undefined;
  if (row && Date.now() - Date.parse(row.at) > GIVE_UP_MS) {
    console.error(`ops replan ${eventId}: ${failure} (given up after a day)`);
    done();
    return "done";
  }
  if (failure !== "busy") console.error(`ops replan ${eventId}: ${failure} (kept pending)`);
  return "pending";
}

/** One poll: pending replans first (oldest first), then new hub events. Never throws for hub errors. */
export async function pollReplanRequests(db: Db): Promise<{ replanned: string[] }> {
  const replanned: string[] = [];
  const userId = opsOwnerId(db);
  if (!userId) return { replanned };

  const pending = db
    .prepare("SELECT event_id, task_id, reason FROM ops_replan_seen WHERE user_id=? AND state='pending' ORDER BY event_id")
    .all(userId) as { event_id: number; task_id: string; reason: string }[];
  for (const p of pending) {
    if ((await runClaimed(db, userId, p.event_id, p.task_id, p.reason)) === "pending") return { replanned }; // busy: later
    replanned.push(p.task_id);
  }

  const cursor = getState(db, userId, CURSOR);
  let since = cursor === null ? 0 : Number(cursor);
  for (let page = 0; page < MAX_PAGES; page++) {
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
        if (taskId && markSeen(db, userId, e.id, taskId, reason)) {
          since = e.id;
          setState(db, userId, CURSOR, String(since)); // claimed: a pending row now carries it
          if ((await runClaimed(db, userId, e.id, taskId, reason)) === "pending") return { replanned };
          replanned.push(taskId);
          continue;
        }
      }
      since = e.id;
    }
    setState(db, userId, CURSOR, String(since));
    // a short page is the last; an empty one too (a hub that ignores since must not make this loop)
    if (r.value.length < PAGE || events.length === 0) break;
  }
  return { replanned };
}
