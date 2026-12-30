import type { BoardPmLog, LanePmLog, PmLogCursor } from "@ops-hub/client";
import { json } from "@/lib/auth/origin";
import { hubFailureResponse, type HubFailure } from "./hub";
import { cached, dropCached, dropCachedUnder, notFound } from "./kanban";
import type { Lane } from "./lane";
import { isPmCap, type PmChatData } from "./pm-chat-shape";
import type { BoardLogData, LaneLogData } from "./pm-log-shape";

/** A board's PM: the chat with it, its log, and the logs of a lane together. Server only. */

// Resource budget (ops-hub budget/d1-budget.json): only an open and visible log reads. A board's: every 30 s while its PM
// works, an event waits or a message was just sent, else every 5 min; a lane's: every 5 min. A day: about 60 first and
// older pages and 400 reads after the newest entry of a board, and at most 100 of a lane. The chat is read on open and
// after a change of the log, about 60 GET /boards/:id/chat a day; with a hub before v3.122 it polls as the log does. The
// cap check reads at most 10 jobs, and only while a message is unread and the board has a job that asks for help. All are
// kept for 30 s.
const MAX_CAP_JOBS = 10;

const chatKey = (id: string) => `chat:${id}`;
const LOG = "pm-log:";

type Failure = { ok: false; reason: "old_hub" } | { ok: false; reason: "no_board" } | HubFailure;
type Loaded<T> = Promise<{ ok: true; value: T } | Failure>;

export function pmFailureResponse(r: Failure) {
  if (r.reason === "old_hub") return json({ error: "old_hub" }, 503);
  if (r.reason === "no_board") return json({ error: "no_board" }, 404);
  return hubFailureResponse(r);
}

/** Why a board's read gave 404: an older hub answers so to the route itself, and then the board is still on its list. */
async function whyNotFound(id: string): Promise<Failure> {
  const boards = await cached("boards", (c) => c.listBoards()).value;
  if (!boards.ok && !notFound(boards)) return boards;
  return { ok: false, reason: boards.ok && !boards.value.some((b) => b.id === id) ? "no_board" : "old_hub" };
}

/** One board's conversation with its PM. */
export async function loadPmChat(id: string): Loaded<PmChatData> {
  const read = cached(chatKey(id), (c) => c.getBoardChat(id));
  const chat = await read.value;
  if (!chat.ok) return notFound(chat) ? whyNotFound(id) : chat;
  const waits = chat.value.messages.some((m) => m.kind === "message" && !m.read_at);
  return { ok: true, value: { chat: chat.value, capped: waits && (await pmCapped(id)), readAt: new Date(read.at).toISOString() } };
}

/** After the owner's message, also one that failed: it may have arrived. */
export function dropPmReads(id: string) {
  dropCached(chatKey(id));
  dropCachedUnder(LOG);
}

/** The `before` or `after` of a request, {} for the newest page, null when it is not a cursor of the log. */
export function logCursor(req: Request): PmLogCursor | null {
  const q = new URL(req.url).searchParams;
  const [before, after] = [q.get("before"), q.get("after")];
  if (before !== null && after !== null) return null;
  if (before !== null) return /^\d{1,14}-\d{1,12}$/.test(before) ? { before } : null;
  if (after !== null) return /^\d{1,12}$/.test(after) ? { after } : null;
  return {};
}

const logKey = (of: string, { before = "", after = "" }: PmLogCursor) => `${LOG}${of}:${before}:${after}`;

/** One board's PM log. New entries drop the kept chat: they can be the PM's answer, or what it noted. */
export async function loadBoardPmLog(id: string, cursor: PmLogCursor): Loaded<BoardLogData> {
  const read = cached<BoardPmLog>(logKey(id, cursor), async (c) => {
    const log = await c.getBoardPmLog(id, cursor);
    if (cursor.after && log.entries.length) dropCached(chatKey(id));
    return log;
  });
  const log = await read.value;
  if (!log.ok) return notFound(log) ? whyNotFound(id) : log;
  return { ok: true, value: { ...log.value, readAt: new Date(read.at).toISOString() } };
}

/** The PM logs of one lane's boards together. */
export async function loadLanePmLog(lane: Lane, cursor: PmLogCursor): Loaded<LaneLogData> {
  const read = cached<LanePmLog>(logKey(`lane=${lane}`, cursor), (c) => c.getLanePmLog({ lane, ...cursor }));
  const log = await read.value;
  if (!log.ok) return notFound(log) ? { ok: false, reason: "old_hub" } : log;
  return { ok: true, value: { ...log.value, readAt: new Date(read.at).toISOString() } };
}

/** Best effort: a failed read counts as "not capped", and the chat then says the PM may be at its daily limit. */
async function pmCapped(id: string): Promise<boolean> {
  const boards = await cached("boards", (c) => c.listBoards()).value;
  const items = boards.ok ? boards.value.find((b) => b.id === id)?.needs_owner.items ?? [] : [];
  const jobs = await Promise.all(items.filter((i) => i.kind === "helpmee").slice(0, MAX_CAP_JOBS).map((i) => cached(`job:${i.job_id}`, (c) => c.getJob(i.job_id)).value));
  return jobs.some((j) => j.ok && j.value.flags?.some((f) => isPmCap(f, Date.now())));
}
