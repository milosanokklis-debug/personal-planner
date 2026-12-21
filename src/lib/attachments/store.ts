import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Db } from "@/lib/db";
import { REPO_RE } from "@/lib/ops/work-mode-stats";
import {
  AGENT_IMAGE_EXTS, AGENT_TYPE_ERROR, type Attachment, type AttachmentScope, IMAGE_ONLY_ERROR, MAX_AGENT_IMAGES_PER_DAY, MAX_ATTACHMENT_BYTES, MAX_CAPTION, anyType, cleanCaption, MIME_BY_EXT,
  SIZE_ERROR, TYPE_ERROR, disposition, extOf, humanSize, isAttachmentId, sanitizeName, splitImages,
} from "./shared";

/**
 * Message attachments: bytes on disk under <data dir>/attachments/<user id>/<random id> (no user-controlled path part),
 * metadata in ops_attachments. An upload is unlinked until it is sent with a message; unlinked uploads older than a day
 * are swept. The concierge gets a "[Attachments: …]" note with names and sizes, plus each file's metadata and, for images
 * only, the bytes (conciergeFiles), so its model can see them. When the concierge gives a hub job a file, the link is
 * kept in ops_attachment_jobs (linkJobs) and the opsctl listener fetches the file by job id (jobAttachments).
 * An agent's image (saveAgentImage) is a console-scope row with agent_target set: "console:<lane>" or "job:<job id>".
 */
export class AttachmentError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
    this.name = "AttachmentError";
  }
}

export type Where = { scope: AttachmentScope; project: string | null };
type Row = Attachment & { user_id: string; scope: AttachmentScope; project: string | null; message_id: string | null; agent_target: string | null; created_at: string };

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;
export const attachmentsRoot = () => join(dirname(process.env.DATABASE_PATH || "./data/planner.db"), "attachments");
function userDir(userId: string): string {
  if (!SAFE_SEGMENT.test(userId)) throw new AttachmentError("Attachments are not available for this account.", 500);
  return join(attachmentsRoot(), userId);
}
const filePath = (userId: string, id: string) => join(userDir(userId), id);

/** scope + project from a request: project is an owner/repo for 'project' and absent otherwise. */
export function validateWhere(scope: unknown, project: unknown): { ok: true; value: Where } | { ok: false; error: string } {
  const p = project === undefined || project === null || project === "" ? null : project;
  if (scope === "concierge" || scope === "personal" || scope === "console") return p === null ? { ok: true, value: { scope, project: null } } : { ok: false, error: `the ${scope} scope has no project` };
  if (scope !== "project") return { ok: false, error: "scope must be concierge, personal, project or console" };
  if (typeof p !== "string" || p.length > 200 || !REPO_RE.test(p)) return { ok: false, error: "project must be owner/repo" };
  return { ok: true, value: { scope, project: p } };
}

const startsWith = (b: Uint8Array, sig: number[], at = 0) => sig.every((x, i) => b[at + i] === x);
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));
const contains = (b: Uint8Array, s: string) => Buffer.from(b.buffer, b.byteOffset, b.byteLength).includes(s, 0, "latin1");
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** The stored Content-Type when the name's extension is allowed and the bytes look like that type; else throws (415). */
export function checkType(name: string, bytes: Uint8Array): string {
  const ext = extOf(name);
  const mime = MIME_BY_EXT[ext];
  if (!mime) throw new AttachmentError(TYPE_ERROR, 415);
  const zip = startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]);
  const ok = (() => {
    switch (ext) {
      case "png": return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      case "jpg": case "jpeg": return startsWith(bytes, [0xff, 0xd8, 0xff]);
      case "gif": return startsWith(bytes, ascii("GIF87a")) || startsWith(bytes, ascii("GIF89a"));
      case "webp": return startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8);
      case "pdf": return startsWith(bytes, ascii("%PDF-"));
      case "xlsx": return zip && contains(bytes, "xl/");
      case "docx": return zip && contains(bytes, "word/");
      default: {
        // Text types: valid UTF-8 without NUL bytes; JSON must parse.
        if (bytes.includes(0)) return false;
        try {
          const text = utf8.decode(bytes);
          if (ext === "json") JSON.parse(text);
          return true;
        } catch {
          return false;
        }
      }
    }
  })();
  if (!ok) throw new AttachmentError(`That file's contents don't match a .${ext} file.`, 415);
  return mime;
}

/** An any-type upload's stored Content-Type: the allowlist one when the bytes match it, else opaque bytes. */
function anyMime(name: string, bytes: Uint8Array): string {
  try {
    return checkType(name, bytes);
  } catch (e) {
    if (e instanceof AttachmentError) return "application/octet-stream";
    throw e;
  }
}

const checkSize = (bytes: Uint8Array) => {
  if (bytes.byteLength === 0) throw new AttachmentError("That file is empty.");
  if (bytes.byteLength > MAX_ATTACHMENT_BYTES) throw new AttachmentError(SIZE_ERROR, 413);
};

/** Validates and stores one upload (unlinked). Throws AttachmentError with a clear message and status. */
export function saveAttachment(db: Db, userId: string, file: { name: string; bytes: Uint8Array }, where: Where, now = new Date()): Attachment {
  const name = sanitizeName(file.name);
  checkSize(file.bytes);
  const mime = anyType(where.scope) ? anyMime(name, file.bytes) : checkType(name, file.bytes);
  return store(db, userId, { name, mime, bytes: file.bytes }, where, now);
}

/** Sweeps, then writes the checked file and its row. */
function store(db: Db, userId: string, file: { name: string; mime: string; bytes: Uint8Array }, where: Where, now: Date, agent: { caption: string | null; target: string } | null = null): Attachment {
  sweepAttachments(db, now);
  const id = randomBytes(16).toString("hex");
  mkdirSync(userDir(userId), { recursive: true, mode: 0o700 });
  writeFileSync(filePath(userId, id), file.bytes, { flag: "wx", mode: 0o600 });
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  try {
    db.prepare("INSERT INTO ops_attachments(id,user_id,scope,project,name,mime,size,sha256,created_at,caption,agent_target) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(id, userId, where.scope, where.project, file.name, file.mime, file.bytes.byteLength, sha256, now.toISOString(), agent?.caption ?? null, agent?.target ?? null);
  } catch (e) {
    rmSync(filePath(userId, id), { force: true });
    throw e;
  }
  return { id, name: file.name, size: file.bytes.byteLength, mime: file.mime };
}

/**
 * Stores an image an agent attaches to its reply in `target`, unlinked until confirmAgentImages. The bytes decide the
 * type and the stored extension. Throws AttachmentError: 400, 413, 415, or 429 over the target's daily limit.
 */
export function saveAgentImage(db: Db, userId: string, file: { name: string; bytes: Uint8Array; caption: string | null }, target: string, now = new Date()): Attachment {
  checkSize(file.bytes);
  const ext = AGENT_IMAGE_EXTS.find((e) => anyMime(`image.${e}`, file.bytes) === MIME_BY_EXT[e]);
  if (!ext) throw new AttachmentError(AGENT_TYPE_ERROR, 415);
  const caption = cleanCaption(file.caption ?? "");
  if (caption && caption.length > MAX_CAPTION) throw new AttachmentError(`caption must be at most ${MAX_CAPTION} characters`);
  const { n } = db.prepare("SELECT count(*) AS n FROM ops_attachments WHERE agent_target=? AND user_id=? AND created_at > ?")
    .get(target, userId, new Date(now.getTime() - DAY).toISOString()) as { n: number };
  if (n >= MAX_AGENT_IMAGES_PER_DAY) throw new AttachmentError(`at most ${MAX_AGENT_IMAGES_PER_DAY} images per chat in 24 hours`, 429);
  const name = sanitizeName(`${sanitizeName(file.name).replace(/\.[A-Za-z0-9]{1,10}$/, "")}.${ext}`);
  return { ...store(db, userId, { name, mime: MIME_BY_EXT[ext], bytes: file.bytes }, CONSOLE_WHERE, now, { caption, target }), caption };
}

/** Marks a target's images as sent, so the sweep keeps them. All or nothing (404); a repeat is a no-op. */
export function confirmAgentImages(db: Db, userId: string, ids: string[], target: string): void {
  db.transaction(() => {
    const link = db.prepare("UPDATE ops_attachments SET message_id=? WHERE id=? AND user_id=? AND agent_target=?");
    for (const id of ids) if (!link.run(`agent:${target}`, id, userId, target).changes) throw new AttachmentError("not found", 404);
  })();
}

const getRow = (db: Db, userId: string, id: string) =>
  isAttachmentId(id) ? (db.prepare("SELECT * FROM ops_attachments WHERE id=? AND user_id=?").get(id, userId) as Row | undefined) : undefined;

/** The owner's attachment with its bytes, or null (also for another user's id). */
export function getAttachment(db: Db, userId: string, id: string): (Attachment & { bytes: Buffer }) | null {
  const row = getRow(db, userId, id);
  if (!row) return null;
  try {
    return { id: row.id, name: row.name, size: row.size, mime: row.mime, bytes: readFileSync(filePath(userId, row.id)) };
  } catch {
    return null;
  }
}

/** Deletes an upload that was not sent yet: "deleted", "not_found" or "linked" (sent attachments stay with their message). */
export function deleteAttachment(db: Db, userId: string, id: string): "deleted" | "not_found" | "linked" {
  const row = getRow(db, userId, id);
  if (!row) return "not_found";
  if (row.message_id) return "linked";
  db.prepare("DELETE FROM ops_attachments WHERE id=? AND user_id=?").run(id, userId);
  rmSync(filePath(userId, id), { force: true });
  return "deleted";
}

/**
 * Links the owner's uploads to a message in the same scope and project. Linking the same ids to the same message again
 * is a no-op (a retried send). Throws AttachmentError for another user's id, an id sent with another message, or one
 * uploaded for another scope or project. All or nothing.
 */
export function linkToMessage(db: Db, userId: string, ids: string[], messageId: string, where: Where): void {
  if (!ids.length) return;
  db.transaction(() => {
    sendable(db, userId, ids, where, messageId);
    const link = db.prepare("UPDATE ops_attachments SET message_id=? WHERE id=? AND user_id=?");
    for (const id of ids) link.run(messageId, id, userId);
  })();
}

/**
 * The owner's uploads for ids, in order, when each can be sent with a message (messageId, or a new one when null) in
 * this scope and project. Throws AttachmentError as linkToMessage does.
 */
export function sendable(db: Db, userId: string, ids: string[], where: Where, messageId: string | null = null): Attachment[] {
  return ids.map((id) => {
    const row = getRow(db, userId, id);
    if (!row || row.agent_target) throw new AttachmentError("An attachment was not found. Remove it and attach the file again.", 404);
    if (row.scope !== where.scope || row.project !== where.project) throw new AttachmentError("That attachment belongs to another thread.", 403);
    if (row.message_id && row.message_id !== messageId) throw new AttachmentError("That attachment was already sent with another message.", 409);
    return { id: row.id, name: row.name, size: row.size, mime: row.mime };
  });
}

/** Undoes linkToMessage for a message that could not be stored. */
export function unlinkMessage(db: Db, userId: string, messageId: string, where: Where): void {
  db.prepare("UPDATE ops_attachments SET message_id=NULL WHERE user_id=? AND message_id=? AND scope=? AND project IS ?").run(userId, messageId, where.scope, where.project);
}

/** Attachments per message id, for messages of one scope and project (chat and thread ids live in separate tables). */
export function listForMessages(db: Db, userId: string, messageIds: string[], where: Where): Map<string, Attachment[]> {
  const out = new Map<string, Attachment[]>();
  if (!messageIds.length) return out;
  const rows = db.prepare(
    `SELECT id, name, size, mime, message_id FROM ops_attachments WHERE user_id=? AND scope=? AND project IS ? AND message_id IN (SELECT value FROM json_each(?)) ORDER BY created_at, rowid`,
  ).all(userId, where.scope, where.project, JSON.stringify(messageIds)) as (Attachment & { message_id: string })[];
  for (const { message_id, ...a } of rows) out.set(message_id, [...(out.get(message_id) ?? []), a]);
  return out;
}

/** Adds each message's attachments (when it has any) to the messages. */
export function withAttachments<M extends { id: string }>(db: Db, userId: string, messages: M[], where: Where): (M & { attachments?: Attachment[] })[] {
  const map = listForMessages(db, userId, messages.map((m) => m.id), where);
  return messages.map((m) => (map.has(m.id) ? { ...m, attachments: map.get(m.id) } : m));
}

const NOTE_MAX = 1000;
/** The plain-text note added to the text sent to the concierge: names and sizes only, or "" when there are none. */
export function attachmentNote(db: Db, userId: string, messageId: string, where: Where): string {
  return noteOf(listForMessages(db, userId, [messageId], where).get(messageId) ?? []);
}

/** The "[Attachments: …]" note for a list of files, or "" for none. */
export function noteOf(list: Attachment[]): string {
  if (!list.length) return "";
  const parts: string[] = [];
  let len = 0;
  for (const [i, a] of list.entries()) {
    const part = `${a.name} (${humanSize(a.size)})`;
    if (len + part.length > NOTE_MAX) {
      parts.push(`+${list.length - i} more`);
      break;
    }
    parts.push(part);
    len += part.length + 2;
  }
  return `[Attachments: ${parts.join(", ")}]`;
}

/** The message text plus the attachment note, for the concierge. */
export const withNote = (text: string, note: string) => (note ? (text ? `${text}\n${note}` : note) : text);

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/**
 * Deletes unlinked uploads older than a day, and files on disk with no row (their user or row was deleted; the
 * database cascade removes rows only). Files younger than an hour are left alone so an upload in flight is never hit.
 */
export function sweepAttachments(db: Db, now = new Date()): void {
  const cutoff = new Date(now.getTime() - DAY).toISOString();
  const stale = db.prepare("SELECT id, user_id FROM ops_attachments WHERE message_id IS NULL AND created_at < ?").all(cutoff) as { id: string; user_id: string }[];
  for (const s of stale) {
    db.prepare("DELETE FROM ops_attachments WHERE id=?").run(s.id);
    if (SAFE_SEGMENT.test(s.user_id)) rmSync(filePath(s.user_id, s.id), { force: true });
  }
  const root = attachmentsRoot();
  let users: string[];
  try {
    users = readdirSync(root);
  } catch {
    return;
  }
  const known = db.prepare("SELECT 1 FROM ops_attachments WHERE id=? AND user_id=?");
  for (const u of users) {
    if (!SAFE_SEGMENT.test(u)) continue;
    let files: string[];
    try {
      files = readdirSync(join(root, u));
    } catch {
      continue;
    }
    for (const f of files) {
      const p = join(root, u, f);
      try {
        if (now.getTime() - statSync(p).mtimeMs < HOUR) continue;
        if (!known.get(f, u)) rmSync(p, { force: true });
      } catch {
        // gone already
      }
    }
  }
}

/** A Work mode thread's attachment scope: a work thread's files stay with its project. */
export const threadWhere = (s: { lane: "work" | "personal"; project: string | null }): Where =>
  s.lane === "work" ? { scope: "project", project: s.project } : { scope: "personal", project: null };

/** Work mode console messages: an owner message's files are linked as "<lane>:<seq>" once the hub has given it a seq. */
export const CONSOLE_WHERE: Where = { scope: "console", project: null };
export const consoleMessageId = (lane: string, seq: number) => `${lane}:${seq}`;

/** A job chat's owner messages link their files as "job:<job id>:<seq>"; no console lane is called "job:...". */
export const jobChatThread = (jobId: string) => `job:${jobId}`;

/** The agent_target of a console lane's thread or of a jobChatThread (which is its own target, also for progress). */
export const agentTarget = (thread: string) => (thread.startsWith("job:") ? thread : `console:${thread}`);

/** The images of `ids` an agent uploaded for exactly this target, in order; any other id is left out. */
export function agentImages(db: Db, userId: string, target: string, ids: string[]): Attachment[] {
  const get = db.prepare("SELECT id, name, size, mime, caption FROM ops_attachments WHERE id=? AND user_id=? AND agent_target=?");
  return ids.map((id) => get.get(id, userId, target) as Attachment | undefined).filter((a) => a !== undefined);
}

/**
 * Adds their files to the messages of a lane console (or of a jobChatThread): the owner's uploads to an owner message,
 * an agent's images to its message, whose text loses the [image:<id>] lines.
 */
export function withConsoleAttachments<M extends { seq: number; role: string; body: Record<string, unknown> }>(db: Db, userId: string, lane: string, messages: M[]): (M & { attachments?: Attachment[] })[] {
  const ids = messages.filter((m) => m.role === "owner").map((m) => consoleMessageId(lane, m.seq));
  const map = listForMessages(db, userId, ids, CONSOLE_WHERE);
  return messages.map((m) => {
    if (m.role === "owner") {
      const files = map.get(consoleMessageId(lane, m.seq));
      return files ? { ...m, attachments: files } : m;
    }
    const s = typeof m.body?.text === "string" ? splitImages(m.body.text) : null;
    if (!s?.ids.length) return m;
    const images = agentImages(db, userId, agentTarget(lane), s.ids);
    return { ...m, body: { ...m.body, text: s.text }, ...(images.length ? { attachments: images } : {}) };
  });
}

/** Images the concierge's model is shown: at most 4 per message and 20 MB in all; other files go as metadata only. */
export const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export const MAX_INLINE_IMAGES = 4;
export const MAX_INLINE_BYTES = 20 * 1024 * 1024;
export type ConciergeFile = Attachment & { data?: string };

/** A chat message's files for the concierge, read at send time (so a queued retry still has them). */
export function conciergeFiles(db: Db, userId: string, messageId: string, where: Where): ConciergeFile[] {
  const list = listForMessages(db, userId, [messageId], where).get(messageId) ?? [];
  let images = 0;
  let total = 0;
  return list.map((a) => {
    const meta = { id: a.id, name: a.name, mime: a.mime, size: a.size };
    if (!IMAGE_MIMES.has(a.mime) || images >= MAX_INLINE_IMAGES || total + a.size > MAX_INLINE_BYTES) return meta;
    const got = getAttachment(db, userId, a.id);
    if (!got || got.bytes.byteLength !== a.size) return meta;
    images++;
    total += a.size;
    return { ...meta, data: got.bytes.toString("base64") };
  });
}

const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isJobId = (v: unknown): v is string => typeof v === "string" && JOB_ID.test(v);

/**
 * Records the concierge's links of the owner's files to hub jobs. An entry counts only when the attachment is the
 * owner's, in the given scope and already sent with a message, and the job id is a plain id; anything else is ignored.
 * Insert-or-ignore, so a replayed reply does not double-link. Returns how many entries were valid.
 */
export function linkJobs(db: Db, userId: string, attach: unknown, where: Where): number {
  if (!Array.isArray(attach)) return 0;
  const ins = db.prepare("INSERT OR IGNORE INTO ops_attachment_jobs(attachment_id, job_id, created_at) VALUES(?,?,?)");
  let n = 0;
  for (const e of attach.slice(0, 50)) {
    const { attachment_id: id, job_id: job } = (e ?? {}) as Record<string, unknown>;
    if (!isAttachmentId(id) || !isJobId(job)) continue;
    const row = getRow(db, userId, id);
    if (!row || !row.message_id || row.agent_target || row.scope !== where.scope || row.project !== where.project) continue;
    ins.run(id, job, new Date().toISOString());
    n++;
  }
  return n;
}

/** The line opsctl's listener looks for in a job's description (opsctl/attachments.py FOOTER). */
export const JOB_FOOTER = "Attachments (the listener saves them under $OPSCTL_ATTACHMENTS):";

/** The owner's unsent console uploads for a new job or a job chat message: images only (by their checked bytes), else 400. */
export function jobImages(db: Db, userId: string, ids: string[]): Attachment[] {
  const files = sendable(db, userId, ids, CONSOLE_WHERE);
  if (files.some((f) => !IMAGE_MIMES.has(f.mime))) throw new AttachmentError(IMAGE_ONLY_ERROR, 400);
  return files;
}

/** The text with the footer naming the files, or the text alone when there are none. */
export const withJobFooter = (text: string, files: Attachment[]) =>
  files.length ? `${text}\n\n${JOB_FOOTER}\n${files.map((f) => `- ${f.name} (${humanSize(f.size)})`).join("\n")}` : text;

/** Marks the uploads sent with messageId and links them to the hub job, all or nothing; a retry is a no-op. */
export function linkToJob(db: Db, userId: string, ids: string[], jobId: string, messageId: string): void {
  if (!ids.length) return;
  db.transaction(() => {
    linkToMessage(db, userId, ids, messageId, CONSOLE_WHERE);
    const ins = db.prepare("INSERT OR IGNORE INTO ops_attachment_jobs(attachment_id, job_id, created_at) VALUES(?,?,?)");
    for (const id of ids) ins.run(id, jobId, new Date().toISOString());
  })();
}

export type JobAttachment = Attachment & { sha256: string };
/** The owner's files linked to a hub job, oldest first. */
export function jobAttachments(db: Db, userId: string, jobId: string): JobAttachment[] {
  if (!isJobId(jobId)) return [];
  return db.prepare(
    `SELECT a.id, a.name, a.mime, a.size, a.sha256 FROM ops_attachment_jobs j JOIN ops_attachments a ON a.id = j.attachment_id
     WHERE j.job_id=? AND a.user_id=? ORDER BY j.created_at, a.created_at, a.rowid`,
  ).all(jobId, userId) as JobAttachment[];
}

/** One file of a job, with its bytes; null unless that attachment is linked to that job. */
export function getJobAttachment(db: Db, userId: string, jobId: string, id: string): (Attachment & { bytes: Buffer }) | null {
  if (!isJobId(jobId) || !isAttachmentId(id)) return null;
  if (!db.prepare("SELECT 1 FROM ops_attachment_jobs WHERE job_id=? AND attachment_id=?").get(jobId, id)) return null;
  return getAttachment(db, userId, id);
}

/** The owner's files of one console message ("<lane>:<seq>"), oldest first. */
export function consoleAttachments(db: Db, userId: string, messageId: string): JobAttachment[] {
  return db.prepare(
    "SELECT id, name, mime, size, sha256 FROM ops_attachments WHERE user_id=? AND scope=? AND message_id=? ORDER BY created_at, rowid",
  ).all(userId, CONSOLE_WHERE.scope, messageId) as JobAttachment[];
}

/** One file of a console message, with its bytes; null unless that attachment belongs to that message. */
export function getConsoleAttachment(db: Db, userId: string, messageId: string, id: string): (Attachment & { bytes: Buffer }) | null {
  const row = getRow(db, userId, id);
  return row && row.scope === CONSOLE_WHERE.scope && row.message_id === messageId ? getAttachment(db, userId, id) : null;
}

/** A stored file as a forced download with safe headers (no sniffing, no caching, sandboxed). */
export function fileResponse(a: Attachment & { bytes: Buffer }): Response {
  // Only an allowlisted name with its allowlisted type keeps it; anything else is served as opaque bytes.
  const type = MIME_BY_EXT[extOf(a.name)] === a.mime ? a.mime : "application/octet-stream";
  return new Response(new Uint8Array(a.bytes), {
    headers: {
      "content-type": type,
      "content-length": String(a.bytes.byteLength),
      "content-disposition": disposition(a.name),
      "x-content-type-options": "nosniff",
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}
