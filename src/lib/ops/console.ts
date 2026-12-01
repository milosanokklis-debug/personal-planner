import type { Console, Lane } from "@ops-hub/client";
import { type Attachment, validateAttachmentIds } from "@/lib/attachments/shared";
import { AttachmentError, CONSOLE_WHERE, noteOf, sendable, withConsoleAttachments, withNote } from "@/lib/attachments/store";
import { json, originOk } from "@/lib/auth/origin";
import { requireApiUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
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

/** The lane console and its messages (after a seq, else the latest), owner messages with their files. */
export async function loadConsoleSnapshot(c: PersonClient, lane: Lane, userId: string, after: number | null = null): Promise<ConsoleSnapshot> {
  const [console, messages] = await Promise.all([c.getConsole(lane), c.consoleMessages(lane, after === null ? undefined : { after })]);
  return { console, messages: withConsoleAttachments(getDb(), userId, lane, messages) };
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
