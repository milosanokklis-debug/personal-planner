import type { BoardChat, BoardChatEntry, BoardInfo, Flag, ProjectLimitsList } from "@ops-hub/client";
import type { TranscriptMessage } from "./console-view";

/** What GET /api/ops/pm/:id answers, and the chat's rules. Client-safe. */
export type PmChatData = { chat: BoardChat; /** The PM used up today's runs, as far as the hub's flags tell. */ capped: boolean; readAt: string };

export const MAX_MESSAGE = 10_000;
/** A PM run that read a message and did not answer by then has most likely ended. */
const RUN_MS = 60 * 60_000;
const SOON_MS = 30_000;
const IDLE_MS = 5 * 60_000;

/** A PM's log entry without the hub's mark for it. */
export const pmText = (text: string) => text.replace(/^manager:\s*/, "");

/** A classic project has no PM. */
export const canChat = (b: BoardInfo) => b.kind === "standing" || (b.mode === "managed" && b.state !== "archived");

export const isPmCap = (f: Pick<Flag, "kind" | "reason" | "set_at" | "cleared_at">, now: number) =>
  f.kind === "helpmee" && !f.cleared_at && f.reason.startsWith("PM limit: project manager: had its") && f.set_at.slice(0, 10) === new Date(now).toISOString().slice(0, 10);

type Wait = "unread" | "capped" | "working" | "ended";
const WAIT_TEXT: Record<Wait, string> = {
  unread: "Waiting for the PM. It may be busy or at its daily limit.",
  capped: "The PM reached today's 20 runs. They reset at 00:00 UTC.",
  working: "The PM is working on this. If no answer comes, its run ended without an answer: see PM results.",
  ended: "The PM read this, but its run may have ended without an answer: see PM results.",
};

/** What an owner message waits for; null once the PM answered it. */
function waitOf(m: BoardChatEntry, { chat, capped, readAt }: PmChatData): Wait | null {
  if (chat.messages.some((x) => x.reply_to === m.seq)) return null;
  if (!m.read_at) return capped ? "capped" : "unread";
  return Date.parse(readAt) - Date.parse(m.read_at) < RUN_MS ? "working" : "ended";
}

const isOwners = (m: BoardChatEntry) => m.kind === "message";

export const pollMs = (d: PmChatData | null) =>
  d?.chat.messages.some((m) => isOwners(m) && ["unread", "working"].includes(waitOf(m, d) ?? "")) ? SOON_MS : IDLE_MS;

const row = (m: BoardChatEntry, role: "owner" | "console"): TranscriptMessage => ({ seq: m.seq, role, kind: "text", body: { text: m.text }, created_at: m.created_at });

/** The transcript: each owner message with its replies under it, or with what it waits for. */
export function chatRows(d: PmChatData): TranscriptMessage[] {
  const { messages } = d.chat;
  const owners = new Set(messages.filter(isOwners).map((m) => m.seq));
  return messages.flatMap((m) => {
    if (!isOwners(m)) return m.reply_to !== null && owners.has(m.reply_to) ? [] : [row(m, "console")];
    const wait = waitOf(m, d);
    return [row(m, "owner"), ...messages.filter((x) => x.reply_to === m.seq).map((x) => row(x, "console")),
      // a negative key: the status is the message's, not an entry of its own
      ...(wait ? [{ seq: -m.seq, role: "console", kind: "status", body: { text: WAIT_TEXT[wait] }, created_at: m.created_at }] : [])];
  });
}

/** `d` with the messages sent after its read; an older one it lacks has left the newest 30. */
export function withSent(d: PmChatData, sent: BoardChatEntry[]): PmChatData {
  const last = d.chat.messages.at(-1)?.seq ?? 0;
  return { ...d, chat: { ...d.chat, messages: [...d.chat.messages, ...sent.filter((s) => s.seq > last)] } };
}

export type Proposal = { goal?: string; limits?: ProjectLimitsList };

/** The newest goal and the newest limits the PM proposed. */
export function pendingProposal(messages: BoardChatEntry[]): Proposal {
  return messages.reduce<Proposal>((found, m) => ({ ...found, ...m.proposal }), {});
}
