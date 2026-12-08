import type { Console, Lane } from "@ops-hub/client";
import { type Attachment, validateAttachmentIds } from "@/lib/attachments/shared";
import { AttachmentError, CONSOLE_WHERE, noteOf, sendable, withConsoleAttachments, withNote } from "@/lib/attachments/store";
import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb, type Db } from "@/lib/db";
import type { ConsoleEntry } from "./console-view";
import { hubFailureResponse, withHub, type PersonClient } from "./hub";
import { parseLane } from "./lane";

/** Server side of the lane console (hub contract v3.16): the browser calls /api/ops/console/*, never the hub. */
export const MAX_CONSOLE_TEXT = 20_000;

/** `after` from the query: absent is null, a non-negative integer is a seq, anything else is invalid. */
export function parseAfter(v: string | null): { ok: true; value: number | null } | { ok: false } {
  if (v === null) return { ok: true, value: null };
  return /^\d{1,15}$/.test(v) ? { ok: true, value: Number(v) } : { ok: false };
}

/** `terminal` from the query (hub v3.58): absent is 1, else an integer from 1 to 1,000,000; anything else is null. */
export function parseTerminal(v: string | null): number | null {
  if (v === null) return 1;
  return /^[1-9]\d{0,6}$/.test(v) && Number(v) <= 1_000_000 ? Number(v) : null;
}

export const BAD_TERMINAL = "terminal must be an integer from 1 to 1000000";

/** The request's ?terminal= (1 when absent), or null when it is bad. */
export const terminalOf = (req: Request) => parseTerminal(new URL(req.url).searchParams.get("terminal"));

/** The terminal as the hub client takes it: terminal 1 sends none, so the hub routes stay as before v3.58. */
export const hubTerminal = (terminal: number) => (terminal === 1 ? undefined : terminal);

/** A terminal name: 1 to 40 characters after trimming, else null. */
export function validateTerminalName(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= 40 ? t : null;
}

/** This user's clear point of a terminal: the page shows only messages after it (0: never cleared). */
export function clearedSeq(db: Db, userId: string, lane: Lane, terminal: number): number {
  const r = db.prepare("SELECT cleared_seq FROM console_clears WHERE user_id = ? AND lane = ? AND terminal = ?").get(userId, lane, terminal) as { cleared_seq: number } | undefined;
  return r?.cleared_seq ?? 0;
}

/** Saves a clear point; it never moves back. Returns the point now stored. */
export function saveClear(db: Db, userId: string, lane: Lane, terminal: number, seq: number): number {
  db.prepare(
    `INSERT INTO console_clears (user_id, lane, terminal, cleared_seq, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (user_id, lane, terminal) DO UPDATE SET cleared_seq = MAX(cleared_seq, excluded.cleared_seq), updated_at = excluded.updated_at`,
  ).run(userId, lane, terminal, seq, new Date().toISOString());
  return clearedSeq(db, userId, lane, terminal);
}

/** The owner's message, trimmed: 1 to 20,000 characters. */
export function validateConsoleText(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  return t && t.length <= MAX_CONSOLE_TEXT ? t : null;
}

type Ctx = { params: Promise<{ lane: string }> };

/** Origin (for a POST), session and lane: the caller's user id and lane, or the error response. */
export async function consoleAuth(req: Request, { params }: Ctx, post = false): Promise<{ userId: string; lane: Lane } | Response> {
  if (post && !originOk(req)) return json({ error: "forbidden" }, 403);
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const lane = parseLane((await params).lane);
  if (!lane) return json({ error: "not_found" }, 404);
  return { userId: user.id, lane };
}

/**
 * consoleAuth, then the request's own check (`invalid`: a 400 message or null), then the hub calls. Each failure is
 * the usual JSON error, and nothing reaches the hub before all checks pass.
 */
export async function consoleCall(
  req: Request,
  ctx: Ctx,
  fn: (c: PersonClient, lane: Lane, userId: string) => Promise<unknown>,
  opts: { post?: boolean; status?: number; invalid?: string | null } = {},
): Promise<Response> {
  const who = await consoleAuth(req, ctx, opts.post);
  if (who instanceof Response) return who;
  if (opts.invalid) return json({ error: opts.invalid }, 400);
  const r = await withHub((c) => fn(c, who.lane, who.userId));
  return r.ok ? json(r.value, opts.status) : hubFailureResponse(r);
}

export type ConsoleSnapshot = { console: Console; messages: ConsoleEntry[] };

/** The lane console and its messages (after a seq, else the latest) past this user's clear point, owner messages with their files. */
export async function loadConsoleSnapshot(c: PersonClient, lane: Lane, userId: string, after: number | null = null, terminal = 1): Promise<ConsoleSnapshot> {
  const t = hubTerminal(terminal);
  const q = { ...(after === null ? {} : { after }), ...(t ? { terminal: t } : {}) };
  const [console, messages] = await Promise.all([c.getConsole(lane, t), c.consoleMessages(lane, Object.keys(q).length ? q : undefined)]);
  const db = getDb();
  const cleared = clearedSeq(db, userId, lane, terminal);
  return { console, messages: withConsoleAttachments(db, userId, lane, messages.filter((m) => m.seq > cleared)) };
}

/**
 * An owner message from a request body {text, attachments?}: the files must be the owner's unsent console uploads, and
 * the text sent to the hub is the trimmed text plus a note naming them (text may be empty when there are files).
 */
export function prepareConsoleMessage(userId: string, body: Record<string, unknown>): { ok: true; text: string; files: Attachment[] } | { ok: false; status: number; error: string } {
  const ids = validateAttachmentIds(body.attachments);
  if (!ids.ok) return { ok: false, status: 400, error: ids.error };
  let files: Attachment[];
  try {
    files = ids.ids.length ? sendable(getDb(), userId, ids.ids, CONSOLE_WHERE) : [];
  } catch (e) {
    if (e instanceof AttachmentError) return { ok: false, status: e.status, error: e.message };
    throw e;
  }
  const text = validateConsoleText(withNote(typeof body.text === "string" ? body.text.trim() : "", noteOf(files)));
  return text === null ? { ok: false, status: 400, error: "text must be 1 to 20000 characters" } : { ok: true, text, files };
}
