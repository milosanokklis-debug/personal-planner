import type { ConsoleMessage, ConsoleState } from "@ops-hub/client";
import type { Attachment } from "@/lib/attachments/shared";
import { parseLane, type Lane } from "./lane";
import { repoOrNone } from "./work-mode-stats";

/** Client-safe helpers for Work Mode's console transcript. Every body is data: shown as text, never as markup. */

/** A console message as the planner serves it: an owner message carries its files. */
export type ConsoleEntry = ConsoleMessage & { attachments?: Attachment[] };

/** A lane console entry or a PLAN job's chat message (hub v3.25): both render through the same transcript. */
/** `tag`: a small label over the entry (the Concierge's "<lane> console"). */
export type TranscriptMessage = Pick<ConsoleMessage, "seq" | "body" | "created_at"> & { role: string; kind: string; attachments?: Attachment[]; tag?: string };

/**
 * Loaded plus newly polled messages, one per seq (the newer copy wins, but keeps the older copy's files when it has
 * none: a poll can read a message before its files are linked), oldest first.
 */
export function mergeMessages(have: ConsoleEntry[], incoming: ConsoleEntry[]): ConsoleEntry[];
export function mergeMessages<M extends TranscriptMessage>(have: M[], incoming: M[]): M[];
export function mergeMessages<M extends TranscriptMessage>(have: M[], incoming: M[]): M[] {
  const by = new Map<number, M>();
  for (const m of have) by.set(m.seq, m);
  for (const m of incoming) {
    const files = m.attachments ?? by.get(m.seq)?.attachments;
    by.set(m.seq, files ? { ...m, attachments: files } : m);
  }
  return [...by.values()].sort((a, b) => a.seq - b.seq);
}

const FAST_POLL_MS = 2_000;
const IDLE_POLL_MS = 10_000;
/** About every 2 s while a turn runs, is due or is stopping; slower when idle. */
export const pollDelay = (state: ConsoleState) => (state === "running" || state === "queued" || state === "stopping" ? FAST_POLL_MS : IDLE_POLL_MS);

export type Display =
  | { type: "owner" | "text" | "status" | "error" | "system"; text: string }
  | { type: "event"; event: string; jobId: string | null; repo: string | null; title: string | null; state: string | null; text: string | null };

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const textOf = (body: Record<string, unknown>) => str(body.text) ?? JSON.stringify(body);

export function displayOf(m: TranscriptMessage): Display | null {
  const b = m.body ?? {};
  if (m.role === "event" || m.kind === "event") {
    return { type: "event", event: str(b.type) ?? "event", jobId: str(b.job_id), repo: str(b.repo), title: str(b.title), state: str(b.state), text: str(b.text) };
  }
  if (m.kind === "tool") return null;
  if (m.kind === "error") return { type: "error", text: textOf(b) };
  if (m.role === "owner") return { type: "owner", text: textOf(b) };
  if (m.role === "system") return { type: "system", text: textOf(b) };
  if (m.kind === "status") return { type: "status", text: textOf(b) };
  return { type: "text", text: textOf(b) };
}

/** The composer's prefix for "Ask the console about this". */
export const jobRef = (j: { id: string; repo: string | null; title: string }) => `About job ${j.id} (${repoOrNone(j.repo)}, "${j.title}"): `;

export const SIDEBAR_VIEW_COOKIE = "wm_sidebar";
export type SidebarView = "projects" | "jobs";
/** A saved "repos" (the tab Projects replaced) opens Projects. */
export const resolveSidebarView = (v: string | undefined): SidebarView => (v === "jobs" ? "jobs" : "projects");

export const LANE_COOKIE = "wm_lane";
/** ?lane= wins, then the remembered cookie, else work. */
export function resolveLane(query: string | string[] | null | undefined, cookie: string | null | undefined): Lane {
  const q = Array.isArray(query) ? query[0] : query;
  return parseLane(q) ?? parseLane(cookie) ?? "work";
}
