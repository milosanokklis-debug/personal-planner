"use client";

import * as React from "react";
import Link from "next/link";
import type { BoardChat, BoardChatEntry, BoardInfo } from "@ops-hub/client";
import { MAX_MESSAGE, chatRows, pendingProposal, pmText, pollMs, withSent, type PmChatData } from "@/lib/ops/pm-chat-shape";
import { messageWaits, pmStatus, type BoardLogData } from "@/lib/ops/pm-log-shape";
import { H2, LABEL, LinkedText, postJson, type Answer } from "./bits";
import { When, useTimes } from "./display";
import { WmButton } from "./controls";
import { PmHealthLine, PmLog, usePmLog } from "./pm-log";
import { PmProposal } from "./pm-proposal";
import { jobHref } from "./shell";
import { Composer, Transcript } from "./transcript";
import { useDraft } from "./use-draft";
import { failure, refusal } from "./use-kanban";
import { useLive } from "./use-live";

/** The level of the headings inside the chat: one below the heading it stands under. */
export type SubHeading = "h2" | "h4";

/** The button that opens the log of a board's PM with the chat, and both while they are open. Only an open one reads the hub. */
export function PmChat({ board, heading, open, onToggle }: { board: BoardInfo; heading: SubHeading; open: boolean; onToggle: () => void }) {
  const id = `pm-chat-${board.id}`;
  return (
    <div className="grid min-w-0 justify-items-start gap-3">
      <PmChatButton board={board} controls={id} open={open} onToggle={onToggle} />
      {open ? <div id={id} className="w-full min-w-0"><Chat key={board.id} board={board} heading={heading} /></div> : null}
    </div>
  );
}

export function PmChatButton({ board, controls, open, onToggle }: { board: BoardInfo; /** The id of what holds the open chat. */ controls: string; open: boolean; onToggle: () => void }) {
  return (
    <WmButton aria-expanded={open} aria-controls={open ? controls : undefined} aria-label={`PM log of ${board.name}`} onClick={onToggle}>
      {open ? "Close the PM log" : "PM log"}
    </WmButton>
  );
}

function sendError(r: Extract<Answer<unknown>, { ok: false }>) {
  if (r.code === "owner_only") return "Only the owner can write to the PM.";
  const lost = r.status === undefined || r.code === "hub_unavailable";
  return lost ? `${failure(r)} Your message may have arrived: look at the chat before you send it again.` : refusal(r);
}

/** With a log the chat does not poll; a failed read is tried again, each time later. */
const RETRY_MS = 30_000;

/** Calls `then` when `value` changes, not for its first one. */
function useOnChange(value: string | undefined, then: () => unknown) {
  const last = React.useRef(value);
  React.useEffect(() => {
    if (last.current !== undefined && last.current !== value) then();
    last.current = value;
  }, [value, then]);
}

/** The PM's log with its health, the composer, and what the PM keeps in mind. A hub before v3.122 has no log: the chat takes its place. */
export function Chat({ board, heading }: { board: BoardInfo; heading: SubHeading }) {
  const { shortDateTime } = useTimes();
  const url = `/api/ops/pm/${encodeURIComponent(board.id)}`;
  const log = usePmLog<BoardLogData>(`${url}/log`, null);
  /** Messages the hub took: a read from before one lacks it. */
  const [sent, setSent] = React.useState<BoardChatEntry[]>([]);
  const all = (d: PmChatData | null) => d && withSent(d, sent);
  const { data: read, online, stale, reload } = useLive<PmChatData>(url, null, (d, failed) => (log.oldHub ? pollMs(all(d)) : failed ? RETRY_MS : null));
  useOnChange(log.data?.newest, reload);
  const data = all(read);
  const health = log.data?.health;
  const [text, setText] = useDraft<string>(`pm:${board.id}`, "");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const tooLong = text.length > MAX_MESSAGE ? `A message has at most ${MAX_MESSAGE} characters.` : null;
  const canSend = online && !sending && !tooLong && text.trim() !== "";

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const r = await postJson<BoardChatEntry>(url, { text });
    setSending(false);
    void log.reload();
    if (!r.ok) {
      setError(sendError(r));
      void reload();
      return;
    }
    setSent((s) => [...s, r.value]);
    setText((now) => (now === text ? "" : now)); // not what was typed meanwhile
  }

  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid min-w-0 content-start gap-3">
          {log.oldHub ? (
            <div className="flex h-80 rounded-tile border border-wm-border bg-wm-panel">
              <Transcript messages={data ? chatRows(data) : []} label={`Chat with the PM of ${board.name}`} empty="No messages yet." loading={!data && !stale}
                unavailable={!stale ? null : data ? `${stale} These are the messages as read ${shortDateTime(data.readAt)}.` : stale} />
            </div>
          ) : health ? <p role="status" aria-label="Is the PM working?"><PmHealthLine health={health} readAt={log.data!.readAt} /></p> : null}
          {data && board.kind === "project" ? <PmProposal heading={heading} projectId={board.id} goal={data.chat.board.goal} proposal={pendingProposal(data.chat.messages)} reload={reload} /> : null}
          <Composer id={`pm-message-${board.id}`} label={`Message to the PM of ${board.name}`} mic="message" placeholder="Write to the PM" value={text} onChange={setText}
            onSend={send} sending={sending} canSend={canSend} error={online ? error ?? tooLong : "You are offline. You can send when the network is back."} />
          {/* newest on top, so under the composer; Tab reaches that one before the log's links */}
          {log.oldHub ? null : <PmLog log={log} label={`PM log of ${board.name}`} className="h-96 overflow-y-auto" waits={health && data ? messageWaits(data.chat.messages, pmStatus(health, log.data!.readAt).key) : undefined} />}
        </div>
        <div className="grid min-w-0 content-start gap-4">
          {stale && !log.oldHub ? <p className="text-[13px] leading-5 text-wm-amber">The PM&apos;s notes and proposal could not be read. {stale}</p> : null}
          {data ? <Notes heading={heading} board={board} chat={data.chat} results={log.oldHub} /> : null}
        </div>
      </div>
    </div>
  );
}

const MEMORY = [["decision", "Decisions"], ["preference", "Preferences"], ["open", "Open points"]] as const;

/** What the PM keeps in mind and, where no log shows it, what it did lately. */
function Notes({ heading, board, chat, results }: { heading: SubHeading; board: BoardInfo; chat: BoardChat; results: boolean }) {
  return (
    <div className="grid min-w-0 content-start gap-4">
      {chat.memory.length ? null : <p className="text-[13px] text-wm-subtle">No decisions, preferences or open points yet.</p>}
      {MEMORY.map(([kind, title]) => {
        const items = chat.memory.filter((m) => m.kind === kind);
        return items.length ? <NoteList heading={heading} key={kind} id={`${kind}-${board.id}`} title={title}>{items.map((m) => <li key={m.id}><LinkedText text={m.text} /></li>)}</NoteList> : null;
      })}
      {!results ? null : chat.results.length ? (
        <NoteList heading={heading} id={`results-${board.id}`} title="PM results">
          {chat.results.map((r) => (
            <li key={r.seq}>
              <span className={LABEL}><When at={r.created_at} /></span> {pmText(r.text)}
              {r.job_id ? <> <Link href={jobHref(r.job_id)} prefetch={false} aria-label={`Job of: ${pmText(r.text)}`} className="text-wm-blue underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wm-blue">Job</Link></> : null}
            </li>
          ))}
        </NoteList>
      ) : <p className="text-[13px] text-wm-subtle">No PM results yet.</p>}
    </div>
  );
}

function NoteList({ heading: Heading, id, title, children }: { heading: SubHeading; id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-1">
      <Heading id={id} className={H2}>{title}</Heading>
      <ul className="grid gap-1.5 text-md leading-5 text-wm-muted [overflow-wrap:anywhere]">{children}</ul>
    </section>
  );
}
