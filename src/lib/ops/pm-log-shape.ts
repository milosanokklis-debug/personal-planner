import type { BoardChatEntry, BoardPmLog, LanePmLog, PmHealth, PmLogEntry } from "@ops-hub/client";
import { pmText } from "./pm-chat-shape";

/** What the PM log routes answer, and the log's rules. Client-safe. */
export type BoardLogData = BoardPmLog & { /** When the hub was read */ readAt: string };
export type LaneLogData = LanePmLog & { readAt: string };
export type LogData = BoardLogData | LaneLogData;

const MINUTE = 60_000;
/** An event that waits longer with nothing to explain it means that the PM does not respond. */
const WAIT_LIMIT_MS = 15 * MINUTE;
const SILENT_MS = 10 * MINUTE;
const RUN_LIMIT_MS = 60 * MINUTE;
const SOON_MS = MINUTE / 2;
const IDLE_MS = 5 * MINUTE;

type State = NonNullable<PmHealth["state"]>;
/** A few words, then a time when there is one. */
type Fact = { text: string; at?: string };
export type PmStatus = { key: "unknown" | "silent" | "working" | "capped" | "waiting" | "idle"; label: string; facts: Fact[] };

const HOLD: Record<NonNullable<State["hold"]>, string> = {
  login: "Its PC must sign in to Claude first.",
  usage: "Claude's usage limit is reached; it starts when the limit resets.",
  blocked: "Runs for projects are on hold.",
  retry: "The last start failed; it is tried again.",
};

/** The runs of the UTC day it is at `readAt`. */
export const runsToday = (s: State, readAt: string) => (s.runs_day === readAt.slice(0, 10) ? s.runs : 0);

/** Whether the PM works, from recorded facts only: the first of these that is true. */
export function pmStatus({ state, device_seen_at }: PmHealth, readAt: string): PmStatus {
  if (!state) return { key: "unknown", label: "Not recorded yet", facts: [] };
  const { running, waiting, hold } = state;
  const over = (at: string | null | undefined, ms: number): at is string => Boolean(at) && Date.parse(readAt) - Date.parse(at!) > ms;
  const silent = (text: string, at: string): PmStatus => ({ key: "silent", label: "Not responding", facts: [{ text, at }] });
  const capped = runsToday(state, readAt) >= state.limit;
  if (over(device_seen_at, SILENT_MS)) return silent("Its PC was last heard", device_seen_at);
  if (running && over(running.since, RUN_LIMIT_MS)) return silent("One run has gone on since", running.since);
  if (!running && !capped && !hold && over(waiting?.since, WAIT_LIMIT_MS)) return silent("No run took the event that waits since", waiting!.since!);
  if (running) return { key: "working", label: "Working now", facts: [{ text: running.line }, { text: "since", at: running.since }] };
  const count = waiting ? `${waiting.count} ${waiting.count === 1 ? "event waits" : "events wait"}` : "";
  if (capped) return { key: "capped", label: "At its daily limit", facts: [{ text: "The runs reset at 00:00 UTC." }, ...(count ? [{ text: `${count}.` }] : [])] };
  if (!waiting) return { key: "idle", label: "Idle", facts: [] };
  return {
    key: "waiting", label: count,
    facts: [{ text: waiting.line }, waiting.since ? { text: "since", at: waiting.since } : { text: "since an unknown time" }, ...(hold ? [{ text: HOLD[hold] }] : [])],
  };
}

type Words = { label: string; text: string; tone: "plain" | "bad" | "owner" };
const ESCALATE = /^manager: escalate:\s*/;
const DROPPED: Partial<Record<NonNullable<PmLogEntry["outcome"]>, string>> = {
  gone: "Event dropped: no longer true", returned: "Event dropped: it came back after two runs", capped: "Event dropped: at the daily limit", not_started: "Event dropped: no run could start",
};

function stepLabel({ step, outcome, acted }: PmLogEntry) {
  if (step === "queued") return "Event";
  if (step === "started") return "Run started";
  if (step === "dropped") return (outcome && DROPPED[outcome]) ?? "Event dropped";
  if (outcome === "failed") return "Run failed";
  if (outcome === "stopped") return "Run stopped by a login or usage limit";
  if (outcome !== "done") return "Run ended, result unknown";
  return acted === null ? "Run ended" : acted ? "Run ended with an action" : "Run ended without an action";
}

/** An entry in words. */
export function entryWords(e: PmLogEntry): Words {
  switch (e.source) {
    case "event": return { label: stepLabel(e), text: e.text, tone: e.outcome === "failed" || e.outcome === "not_started" ? "bad" : "plain" };
    case "message": return { label: "Message to the PM", text: e.text, tone: "plain" };
    case "reply": return { label: "Answer", text: pmText(e.text), tone: "plain" };
    case "action": return ESCALATE.test(e.text) ? { label: "Raised to you", text: e.text.replace(ESCALATE, ""), tone: "owner" } : { label: "Action", text: pmText(e.text), tone: "plain" };
  }
}

/** Both lists without doubles, newest first; `b` has the newer copy of an entry that is in both. */
const merged = (a: PmLogEntry[], b: PmLogEntry[]) =>
  [...new Map([...a, ...b].map((e) => [e.seq, e])).values()].sort((x, y) => Date.parse(y.at) - Date.parse(x.at) || y.seq - x.seq);

/** `d` with a read after its newest entry; reads can arrive in another order than they were made. */
export function withNewer<T extends LogData>(d: T, next: T): T {
  const latest = next.readAt < d.readAt ? d : next;
  return { ...latest, entries: merged(d.entries, next.entries), older: d.older, newest: Number(next.newest) > Number(d.newest) ? next.newest : d.newest };
}

/** `d` with the page before its oldest entry. */
export const withOlder = <T extends LogData>(d: T, page: T): T => ({ ...d, entries: merged(page.entries, d.entries), older: page.older });

const healths = (d: LogData) => ("boards" in d ? d.boards.map((b) => b.health) : [d.health]);

/** Soon while something runs or waits that can move, or the owner's message was just sent. */
export function logPollMs(d: LogData | null): number {
  if (!d) return IDLE_MS;
  const keys = healths(d).map((h) => pmStatus(h, d.readAt).key);
  if (keys.some((k) => k === "working" || k === "waiting")) return SOON_MS;
  const [last] = d.entries;
  const asked = last?.source === "message" && Date.parse(d.readAt) - Date.parse(last.at) < RUN_LIMIT_MS;
  return asked && !keys.every((k) => k === "capped" || k === "silent") ? SOON_MS : IDLE_MS;
}

/** What each unanswered message waits for, by the time it was sent: the log's entry of a message has another number than the chat's. */
export function messageWaits(messages: BoardChatEntry[], status: PmStatus["key"]): Map<string, string> {
  const answered = new Set(messages.map((m) => m.reply_to));
  const text = (m: BoardChatEntry) => m.read_at ? "The PM read this and has not answered yet." : status === "capped" ? "The PM is at its daily limit. The runs reset at 00:00 UTC." : "Waiting for the PM.";
  return new Map(messages.filter((m) => m.kind === "message" && !answered.has(m.seq)).map((m) => [m.created_at, text(m)]));
}
