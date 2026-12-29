import type { BoardChatEntry, BoardPmLog, LanePmLog, PmHealth, PmLogEntry } from "@ops-hub/client";

/** What the PM log routes answer, and the log's rules. Client-safe. */
export type BoardLogData = BoardPmLog & { readAt: string };
export type LaneLogData = LanePmLog & { readAt: string };
type LogData = BoardLogData | LaneLogData;
export type PmStatus = { key: "unknown" | "silent" | "working" | "capped" | "waiting" | "idle"; label: string; facts: { text: string; at?: string }[] };

export function pmStatus(h: PmHealth, readAt: string): PmStatus { void [h, readAt]; return { key: "unknown", label: "", facts: [] }; }
export function runsToday(s: NonNullable<PmHealth["state"]>, readAt: string): number { void [s, readAt]; return -1; }
export function entryWords(e: PmLogEntry): { label: string; text: string; tone: "plain" | "bad" | "owner" } { void e; return { label: "", text: "", tone: "plain" }; }
export function withNewer<T extends LogData>(d: T, next: T): T { void next; return d; }
export function withOlder<T extends LogData>(d: T, page: T): T { void page; return d; }
export function logPollMs(d: LogData | null): number { void d; return 0; }
export function messageWaits(messages: BoardChatEntry[], status: PmStatus["key"]): Map<string, string> { void [messages, status]; return new Map(); }
