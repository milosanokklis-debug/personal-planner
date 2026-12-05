import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { validateAttachmentIds } from "@/lib/attachments/shared";
import { attachmentNote, threadWhere, withNote } from "@/lib/attachments/store";
import { conciergeConversationId, sendToConcierge } from "./concierge";
import { engineFor } from "./engine";
import type { Lane } from "./lane";
import { opsOwnerId } from "./owner";
import { speechEngineOf } from "./settings";
import type { ThreadMessage } from "./thread-shape";
import { REPO_RE } from "./work-mode-stats";

/**
 * Work mode threads: the same outbox as the concierge chat (src/lib/ops/chat.ts), over its own table, with one
 * conversation per project ("work:<owner>/<repo>") or the personal lane ("personal"). A message is stored first, then
 * delivered; while the concierge is unreachable it stays queued and goes later, oldest first within its lane. The conversation id is
 * always derived here from the validated lane and project, never taken from the browser.
 */
export const MAX_TEXT = 4000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A refused token or garbled reply is retried this many times (about an hour of minute loops), then failed. */
const MAX_CAPPED_TRIES = 60;

export type ThreadScope = { lane: "work" | "personal"; project: string | null };
type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

/** Lane and project from the query or body: work needs an owner/repo project; personal has none. */
export function validateScope(lane: unknown, project: unknown): Valid<ThreadScope> {
  if (lane !== "work" && lane !== "personal") return { ok: false, error: "lane must be work or personal" };
  const p = project === undefined || project === null || project === "" ? null : project;
  if (lane === "personal") return p === null ? { ok: true, value: { lane, project: null } } : { ok: false, error: "the personal thread has no project" };
  if (typeof p !== "string" || p.length > 200 || !REPO_RE.test(p)) return { ok: false, error: "project must be owner/repo" };
  return { ok: true, value: { lane, project: p } };
}

export function validateThread(b: Record<string, unknown>): Valid<ThreadScope & { id: string; text: string }> {
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const files = validateAttachmentIds(b.attachments);
  if (!files.ok) return files;
  if (!text && !files.ids.length) return { ok: false, error: "text is required" };
  if (text.length > MAX_TEXT) return { ok: false, error: `text is longer than ${MAX_TEXT} characters` };
  if (b.id !== undefined && (typeof b.id !== "string" || !ID.test(b.id))) return { ok: false, error: "id must be 1-64 letters, digits, - or _" };
  const scope = validateScope(b.lane, b.project);
  if (!scope.ok) return scope;
  return { ok: true, value: { ...scope.value, id: (b.id as string | undefined) ?? randomUUID(), text } };
}

export const conversationOf = (s: ThreadScope) => engineFor(s.lane).conversationIdFor(s.project);

const COLS = "id, lane, project, text, state, reply, created_at, sent_at, last_error";
/** The thread's last `limit` messages, oldest first. */
export function listThread(db: Db, userId: string, conversationId: string, limit = 100): ThreadMessage[] {
  return (db.prepare(`SELECT ${COLS} FROM ops_thread_messages WHERE user_id=? AND conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?`)
    .all(userId, conversationId, limit) as ThreadMessage[]).reverse();
}
const getMessage = (db: Db, userId: string, id: string) =>
  db.prepare(`SELECT ${COLS} FROM ops_thread_messages WHERE user_id=? AND id=?`).get(userId, id) as ThreadMessage | undefined;

// One delivery run per user at a time (own key, not the chat outbox's), so the minute loop and a new message never send twice.
const g = globalThis as unknown as { __opsThreadFlush?: Map<string, Promise<void>> };
const flushing = (g.__opsThreadFlush ??= new Map<string, Promise<void>>());

export function flushThreadsFor(db: Db, userId: string): Promise<void> {
  const prev = flushing.get(userId) ?? Promise.resolve();
  const next = prev.then(() => deliverQueued(db, userId)).catch((e: unknown) => console.error(`ops threads: ${e instanceof Error ? e.message : e}`));
  flushing.set(userId, next);
  return next;
}

async function deliverQueued(db: Db, userId: string): Promise<void> {
  const speechEngine = speechEngineOf(db, userId);
  const queued = db.prepare("SELECT id, lane, project, conversation_id, text, attempts FROM ops_thread_messages WHERE user_id=? AND state='queued' ORDER BY created_at, rowid")
    .all(userId) as { id: string; lane: ThreadScope["lane"]; project: string | null; conversation_id: string; text: string; attempts: number }[];
  // Each lane can have its own concierge: one that is down holds back only its own lane's messages.
  const blocked = new Set<Lane>();
  for (const q of queued) {
    if (blocked.has(q.lane)) continue;
    const text = `${engineFor(q.lane).tag(q.project)}\n${withNote(q.text, attachmentNote(db, userId, q.id, threadWhere(q)))}`;
    const r = await sendToConcierge({ conversation_id: conciergeConversationId(q.conversation_id), message_id: q.id, text, ...(speechEngine ? { speech_engine: speechEngine } : {}) }, q.lane);
    const now = new Date().toISOString();
    if (r.ok) {
      db.prepare("UPDATE ops_thread_messages SET state='sent', reply=?, sent_at=?, attempts=attempts+1, last_error=NULL WHERE id=? AND user_id=?").run(r.reply, now, q.id, userId);
      continue;
    }
    if (r.retry === "never" || (r.retry === "capped" && q.attempts + 1 >= MAX_CAPPED_TRIES)) {
      db.prepare("UPDATE ops_thread_messages SET state='failed', attempts=attempts+1, last_error=? WHERE id=? AND user_id=?").run(r.reason, q.id, userId);
      continue;
    }
    db.prepare("UPDATE ops_thread_messages SET attempts=attempts+1, last_error=? WHERE id=? AND user_id=?").run(r.reason, q.id, userId);
    blocked.add(q.lane); // still unreachable or refused: keep this and the rest of its lane queued, in order
  }
}

/** Stores the message (once per client id), then tries to deliver the queue. Throws "id_taken" for another user's id. */
export async function postThreadMessage(db: Db, userId: string, m: ThreadScope & { id: string; text: string }): Promise<ThreadMessage> {
  const existing = getMessage(db, userId, m.id);
  if (!existing) {
    const taken = db.prepare("SELECT 1 FROM ops_thread_messages WHERE id=?").get(m.id);
    if (taken) throw new Error("id_taken");
    db.prepare("INSERT INTO ops_thread_messages(id,user_id,lane,project,conversation_id,text,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(m.id, userId, m.lane, m.project, conversationOf(m), m.text, new Date().toISOString());
  }
  if (!existing || existing.state === "queued") await flushThreadsFor(db, userId);
  return getMessage(db, userId, m.id)!;
}

/** The minute loop: deliver the owner's queued thread messages. */
export async function flushThreads(db: Db): Promise<void> {
  const userId = opsOwnerId(db);
  if (userId) await flushThreadsFor(db, userId);
}
