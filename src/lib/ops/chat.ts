import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";
import { validateAttachmentIds } from "@/lib/attachments/shared";
import { type Where, attachmentNote, conciergeFiles, linkJobs, withNote } from "@/lib/attachments/store";
import { sendToConcierge } from "./concierge";
import { getState, opsOwnerId, setState } from "./owner";
import { speechEngineOf } from "./settings";

/**
 * Chat with the concierge through a local outbox: a message is stored first, then delivered; while the concierge is
 * unreachable it stays queued, and the outbox (on each new message and once a minute) delivers queued messages one at a
 * time, oldest first, stopping at the first that still cannot go. So a message dictated while the PC is off arrives,
 * in order, when it is back. One current conversation per owner ("owner" until Clear chat starts a new one); older rows are archived, not deleted.
 */
import type { ChatMessage } from "./chat-shape";


export const CONVERSATION_ID = "owner";
/** The user's current conversation id: "owner" until the first Clear chat, then the id that Clear chat made. */
export function currentConversation(db: Db, userId: string): string {
  return getState(db, userId, "chat_conversation") ?? CONVERSATION_ID;
}

/** Clear chat: later messages use a new conversation id, so the concierge starts with no old context. Old rows are kept. */
export function clearConversation(db: Db, userId: string): string {
  const id = `owner-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`;
  setState(db, userId, "chat_conversation", id);
  return id;
}

const CONCIERGE: Where = { scope: "concierge", project: null };
export const MAX_TEXT = 4000;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A refused token or garbled reply is retried this many times (about an hour of minute loops), then failed. */
const MAX_CAPPED_TRIES = 60;

export function validateChat(b: Record<string, unknown>): { ok: true; id: string; text: string } | { ok: false; error: string } {
  const text = typeof b.text === "string" ? b.text.trim() : "";
  const files = validateAttachmentIds(b.attachments);
  if (!files.ok) return files;
  if (!text && !files.ids.length) return { ok: false, error: "text is required" };
  if (text.length > MAX_TEXT) return { ok: false, error: `text is longer than ${MAX_TEXT} characters` };
  if (b.id !== undefined && (typeof b.id !== "string" || !ID.test(b.id))) return { ok: false, error: "id must be 1-64 letters, digits, - or _" };
  return { ok: true, id: (b.id as string | undefined) ?? randomUUID(), text };
}

const COLS = "id, text, state, reply, created_at, sent_at, last_error";
export function listMessages(db: Db, userId: string, limit = 100): ChatMessage[] {
  return (db.prepare(`SELECT ${COLS} FROM ops_chat_messages WHERE user_id=? AND conversation_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?`).all(userId, currentConversation(db, userId), limit) as ChatMessage[]).reverse();
}
const getMessage = (db: Db, userId: string, id: string) =>
  db.prepare(`SELECT ${COLS} FROM ops_chat_messages WHERE user_id=? AND id=?`).get(userId, id) as ChatMessage | undefined;

// One delivery run per user at a time, so the minute loop and a new message never send the same row twice.
const g = globalThis as unknown as { __opsChatFlush?: Map<string, Promise<void>> };
const flushing = (g.__opsChatFlush ??= new Map<string, Promise<void>>());

export function flushUser(db: Db, userId: string): Promise<void> {
  const prev = flushing.get(userId) ?? Promise.resolve();
  const next = prev.then(() => deliverQueued(db, userId)).catch((e: unknown) => console.error(`ops chat: ${e instanceof Error ? e.message : e}`));
  flushing.set(userId, next);
  return next;
}

async function deliverQueued(db: Db, userId: string): Promise<void> {
  const speechEngine = speechEngineOf(db, userId);
  const queued = db
    .prepare("SELECT id, conversation_id, text, attempts, last_error FROM ops_chat_messages WHERE user_id=? AND state='queued' ORDER BY created_at, rowid")
    .all(userId) as { id: string; conversation_id: string; text: string; attempts: number; last_error: string | null }[];
  for (const q of queued) {
    const files = conciergeFiles(db, userId, q.id, CONCIERGE);
    const r = await sendToConcierge({
      conversation_id: q.conversation_id, message_id: q.id, text: withNote(q.text, attachmentNote(db, userId, q.id, CONCIERGE)),
      ...(files.length ? { attachments: files } : {}), ...(speechEngine ? { speech_engine: speechEngine } : {}),
    });
    const now = new Date().toISOString();
    if (r.ok) {
      // The concierge gave a job one of the owner's files: keep the link next to the file (ops_attachment_jobs).
      linkJobs(db, userId, r.attach, CONCIERGE);
      db.prepare("UPDATE ops_chat_messages SET state='sent', reply=?, sent_at=?, attempts=attempts+1, last_error=NULL WHERE id=? AND user_id=?").run(r.reply, now, q.id, userId);
      continue;
    }
    const failed = r.retry === "never" || (r.retry === "capped" && q.attempts + 1 >= MAX_CAPPED_TRIES);
    // Once per new reason and when it gives up, so a PC that is off for a day does not log every minute. No secrets in it.
    if (failed || r.reason !== q.last_error) console.error(`ops chat: message ${q.id} ${failed ? "failed" : "not sent"}: ${r.reason}`);
    if (failed) {
      db.prepare("UPDATE ops_chat_messages SET state='failed', attempts=attempts+1, last_error=? WHERE id=? AND user_id=?").run(r.reason, q.id, userId);
      continue;
    }
    db.prepare("UPDATE ops_chat_messages SET attempts=attempts+1, last_error=? WHERE id=? AND user_id=?").run(r.reason, q.id, userId);
    return; // still unreachable or refused: keep this and everything after it queued, in order
  }
}

/** Stores the message (once per client id), then tries to deliver the queue. */
export async function postMessage(db: Db, userId: string, id: string, text: string): Promise<ChatMessage> {
  const existing = getMessage(db, userId, id);
  if (!existing) {
    const taken = db.prepare("SELECT 1 FROM ops_chat_messages WHERE id=?").get(id);
    if (taken) throw new Error("id_taken");
    db.prepare("INSERT INTO ops_chat_messages(id,user_id,conversation_id,text,created_at) VALUES(?,?,?,?,?)").run(id, userId, currentConversation(db, userId), text, new Date().toISOString());
  }
  if (!existing || existing.state === "queued") await flushUser(db, userId);
  return getMessage(db, userId, id)!;
}

/** The minute loop: deliver the owner's queued messages. */
export async function flushChatOutbox(db: Db): Promise<void> {
  const userId = opsOwnerId(db);
  if (userId) await flushUser(db, userId);
}
