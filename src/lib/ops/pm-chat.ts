import type { HubFailure } from "./hub";
import { cached, notFound } from "./kanban";
import { isPmCap, type PmChatData } from "./pm-chat-shape";

// Resource budget (ops-hub budget/d1-budget.json): only an open and visible chat reads: every 30 s while a message
// waits for its reply, else every 5 min, about 300 GET /boards/:id/chat a day. The cap check reads at most 10 jobs, and
// only while a message is unread and the board has a job that asks for help. All are kept for 30 s.
const MAX_CAP_JOBS = 10;

export const chatKey = (id: string) => `chat:${id}`;

/** One board's conversation with its PM. Server only. */
export async function loadPmChat(id: string): Promise<{ ok: true; value: PmChatData } | { ok: false; reason: "old_hub" } | { ok: false; reason: "no_board" } | HubFailure> {
  const read = cached(chatKey(id), (c) => c.getBoardChat(id));
  const chat = await read.value;
  if (chat.ok) {
    const waits = chat.value.messages.some((m) => m.kind === "message" && !m.read_at);
    return { ok: true, value: { chat: chat.value, capped: waits && (await pmCapped(id)), readAt: new Date(read.at).toISOString() } };
  }
  if (!notFound(chat)) return chat;
  // An older hub answers 404 to the route itself: then the board is still on its list.
  const boards = await cached("boards", (c) => c.listBoards()).value;
  if (!boards.ok && !notFound(boards)) return boards;
  return { ok: false, reason: boards.ok && !boards.value.some((b) => b.id === id) ? "no_board" : "old_hub" };
}

/** Best effort: a failed read counts as "not capped", and the chat then says the PM may be at its daily limit. */
async function pmCapped(id: string): Promise<boolean> {
  const boards = await cached("boards", (c) => c.listBoards()).value;
  const items = boards.ok ? boards.value.find((b) => b.id === id)?.needs_owner.items ?? [] : [];
  const jobs = await Promise.all(items.filter((i) => i.kind === "helpmee").slice(0, MAX_CAP_JOBS).map((i) => cached(`job:${i.job_id}`, (c) => c.getJob(i.job_id)).value));
  return jobs.some((j) => j.ok && j.value.flags?.some((f) => isPmCap(f, Date.now())));
}
