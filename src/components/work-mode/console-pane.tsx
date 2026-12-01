"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, Maximize2, RotateCcw, Square } from "lucide-react";
import type { Console } from "@ops-hub/client";
import { AttachmentDropZone, AttachmentLinks, AttachmentPicker, useAttachments } from "@/components/attachments/attachment-picker";
import type { Attachment } from "@/lib/attachments/shared";
import type { Lane } from "@/lib/ops/lane";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import { displayOf, mergeMessages, pollDelay, type ConsoleEntry, type Display } from "@/lib/ops/console-view";
import { BUTTON, FIELD_BORDER, MicButton, appendPhrase, postJson, shortTime, stateLabel } from "./bits";
import { jobHref } from "./shell";

const BUSY: Console["state"][] = ["running", "queued", "stopping"];

/**
 * The lane console as a Claude Code style transcript: owner prompts, console output, collapsed tool calls, status
 * lines, hub events and system notes; a running indicator with Stop; and the composer. Polls ?after=<seq> about every
 * 2 s while a turn is live, slower when idle. Every message body is shown as text. `embedded`: a fixed-height window
 * under the dashboard's h1, with an h2 and a link to the full console.
 */
export function ConsolePane({ lane, initial, draft, embedded }: { lane: Lane; initial: ConsoleSnapshot | null; draft?: string; embedded?: boolean }) {
  const [con, setCon] = React.useState<Console | null>(initial?.console ?? null);
  const [messages, setMessages] = React.useState<ConsoleEntry[]>(initial?.messages ?? []);
  const [text, setText] = React.useState(draft ?? "");
  const [sending, setSending] = React.useState(false);
  const files = useAttachments({ scope: "console" });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<"stop" | "reset" | null>(null);
  // The poll cursor moves only with what a poll returned: an owner message just posted can have a higher seq than an
  // event the hub logged before it, which the next poll must still fetch.
  const polledSeq = React.useRef(initial?.messages.at(-1)?.seq ?? 0);
  const stateRef = React.useRef<Console["state"]>(initial?.console.state ?? "idle");
  // Bumped by each send, stop or reset: a poll started before it must not overwrite the newer state.
  const actionGen = React.useRef(0);
  const wake = React.useRef<() => void>(() => {});
  React.useEffect(() => {
    stateRef.current = con?.state ?? "idle";
  });

  React.useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(tick, ms);
    };
    const tick = async () => {
      if (!document.hidden) {
        try {
          const gen = actionGen.current;
          const q = polledSeq.current ? `?after=${polledSeq.current}` : "";
          const res = await fetch(`/api/ops/console/${lane}${q}`);
          if (res.ok && alive) {
            const s = (await res.json()) as ConsoleSnapshot;
            polledSeq.current = Math.max(polledSeq.current, s.messages.at(-1)?.seq ?? 0);
            setMessages((m) => mergeMessages(m, s.messages));
            if (gen === actionGen.current) {
              stateRef.current = s.console.state;
              setCon(s.console);
            }
          }
        } catch {
          // the next poll tries again
        }
      }
      if (alive) schedule(pollDelay(stateRef.current));
    };
    wake.current = () => schedule(pollDelay("queued"));
    schedule(pollDelay(stateRef.current));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [lane]);

  async function send() {
    const t = text.trim();
    if (!canSend) return;
    setSending(true);
    setError(null);
    const r = await postJson<ConsoleEntry>(`/api/ops/console/${lane}/messages`, files.ids.length ? { text: t, attachments: files.ids } : { text: t });
    setSending(false);
    if (!r.ok) return setError(`${r.error} Your text is still in the box.`);
    actionGen.current++;
    setText("");
    files.clear();
    setMessages((m) => mergeMessages(m, [r.value]));
    setCon((c) => (c && c.state === "idle" ? { ...c, state: "queued" } : c));
    stateRef.current = "queued";
    wake.current();
  }

  async function act(path: "stop" | "reset") {
    if (path === "reset" && !window.confirm("Start a new conversation? The console forgets this session; the history stays.")) return;
    setError(null);
    setPending(path);
    const r = await postJson<Console>(`/api/ops/console/${lane}/${path}`);
    setPending(null);
    if (!r.ok) return setError(r.error);
    actionGen.current++;
    setCon(r.value);
    stateRef.current = r.value.state;
    wake.current();
  }

  const state = con?.state ?? "idle";
  const busy = BUSY.includes(state);
  const canSend = (text.trim() !== "" || files.ids.length > 0) && !sending && !files.busy;
  const Title = embedded ? "h2" : "h1";
  return (
    <section aria-labelledby="console-title" className={embedded ? "flex h-96 flex-col overflow-hidden rounded border border-wm-border bg-wm-panel" : "flex h-full flex-col"}>
      <header className={`flex min-h-12 shrink-0 items-center border-b border-wm-border px-4 ${embedded ? "flex-wrap gap-x-3 gap-y-1 py-1.5" : "gap-3"}`}>
        <Title id="console-title" className="font-mono text-base font-semibold">
          <span className="text-wm-subtle">❯</span> {lane} console
        </Title>
        <span className="font-mono text-xs text-wm-subtle">{con ? state : "offline"}</span>
        <button type="button" onClick={() => act("reset")} disabled={pending === "reset"} className={`${BUTTON} ml-auto`}>
          <RotateCcw aria-hidden className="size-3" /> New conversation
        </button>
        {embedded ? (
          <Link href={`/ops/work-mode/console?lane=${lane}`} className={BUTTON}>
            <Maximize2 aria-hidden className="size-3" /> Open full console
          </Link>
        ) : null}
      </header>

      <Transcript messages={messages} unavailable={initial === null && messages.length === 0} />

      <div className="shrink-0 border-t border-wm-border bg-wm-frame px-4 pt-2 pb-3">
        <div className="flex min-min-h-8 items-center gap-2 font-mono text-[13px]">
          <p role="status" className="flex min-w-0 items-center gap-2">
            {busy ? (
              <>
                <span aria-hidden className="text-wm-amber motion-safe:animate-pulse">✻</span>
                <span className="text-wm-amber">{state === "stopping" ? "Stopping…" : state === "queued" ? "Waiting for the PC…" : "Working…"}</span>
                {con?.status ? <span className="truncate text-wm-muted">{con.status}</span> : null}
              </>
            ) : state === "error" ? (
              <span className="text-wm-red">The last turn ended with an error. Send a message to try again.</span>
            ) : null}
          </p>
          {state === "running" || state === "queued" ? (
            <button type="button" onClick={() => act("stop")} disabled={pending === "stop"} aria-busy={pending === "stop"}
              className={`${BUTTON} ml-auto border-wm-red/80 text-wm-red`}>
              <Square aria-hidden className="size-3" /> {pending === "stop" ? "Stopping…" : "Stop"}
            </button>
          ) : null}
        </div>
        <AttachmentDropZone attachments={files} tone="wm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            className={`rounded border ${FIELD_BORDER} bg-wm-backdrop focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-wm-blue`}
          >
            <label htmlFor="console-text" className="sr-only">Message to the {lane} console</label>
            <textarea id="console-text" rows={3} value={text} maxLength={20_000} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
              name="message" placeholder="Ask about a job, or tell the console what to do (Enter sends, Shift+Enter adds a line)…"
              className="block w-full resize-none bg-transparent px-3 py-2 font-mono text-base text-wm-text md:text-sm placeholder:text-wm-subtle focus:outline-none" />
            <div className="flex items-center gap-2 px-2 pb-2">
              <AttachmentPicker attachments={files} tone="wm" />
              <MicButton field={`the ${lane} console message`} onText={(t) => setText((v) => appendPhrase(v, t))} />
              {error ? <p role="alert" className="min-w-0 text-[13px] break-words text-wm-red">{error}</p> : null}
              <button type="submit" aria-label={sending ? "Sending…" : "Send"} aria-busy={sending} disabled={!canSend}
                className="ml-auto grid size-8 place-items-center rounded bg-wm-text text-wm-backdrop hover:bg-wm-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue disabled:opacity-40">
                <ArrowUp aria-hidden className="size-4" />
              </button>
            </div>
          </form>
        </AttachmentDropZone>
      </div>
    </section>
  );
}

function Transcript({ messages, unavailable }: { messages: ConsoleEntry[]; unavailable: boolean }) {
  const box = React.useRef<HTMLDivElement>(null);
  const pinned = React.useRef(true);
  const [isPinned, setIsPinned] = React.useState(true);
  const last = messages.at(-1)?.seq;
  const setPin = (v: boolean) => {
    pinned.current = v;
    setIsPinned((p) => (p === v ? p : v));
  };
  // Follow new output (and open at the bottom) while pinned.
  React.useLayoutEffect(() => {
    const b = box.current;
    if (b && pinned.current) b.scrollTop = b.scrollHeight;
  }, [last, messages.length]);
  return (
    <div className="relative min-h-0 flex-1">
    <div ref={box} role="log" aria-label="Console transcript" className="h-full overflow-y-auto px-4 py-3"
      onScroll={(e) => {
        const b = e.currentTarget;
        setPin(b.scrollHeight - b.scrollTop - b.clientHeight <= 24);
      }}>
      {unavailable ? <p className="font-mono text-[13px] text-wm-amber">The console could not be loaded from the hub. Retrying…</p> : null}
      {!unavailable && messages.length === 0 ? (
        <p className="font-mono text-[13px] text-wm-subtle">No messages yet. The console also speaks up when a job in this lane changes.</p>
      ) : null}
      <ol className="grid gap-3.5">
        {messages.map((m) => (
          <li key={m.seq}>
            <Entry d={displayOf(m)} at={m.created_at} files={m.attachments} />
          </li>
        ))}
      </ol>
    </div>
    {isPinned ? null : (
      <button type="button" className={`${BUTTON} absolute right-4 bottom-3 shadow`}
        onClick={() => {
          setPin(true);
          if (box.current) box.current.scrollTop = box.current.scrollHeight;
        }}>
        <ArrowDown aria-hidden className="size-4" /> Jump to bottom
      </button>
    )}
    </div>
  );
}


function Entry({ d, at, files }: { d: Display; at: string; files?: Attachment[] }) {
  switch (d.type) {
    case "owner":
      return (
        <div data-role="owner" className="flex gap-2 rounded border-l-2 border-wm-blue bg-wm-card px-3 py-2.5">
          <span aria-hidden className="font-mono text-wm-blue">❯</span>
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[13px] leading-relaxed break-words whitespace-pre-wrap">{d.text}</p>
            <AttachmentLinks items={files} tone="wm" className="mt-1.5 justify-start" />
          </div>
          <time dateTime={at} className="shrink-0 font-mono text-xs text-wm-subtle">{shortTime(at)}</time>
        </div>
      );
    case "text":
      return (
        <div data-role="text" className="flex gap-2 pl-1">
          <span aria-hidden className="font-mono text-wm-text">⏺</span>
          <p className="min-w-0 flex-1 leading-relaxed break-words whitespace-pre-wrap">{d.text}</p>
        </div>
      );
    case "tool":
      return (
        <details data-role="tool" className="group ml-5 rounded border border-wm-border bg-wm-frame">
          <summary className="flex cursor-pointer items-center gap-2 px-2 py-1 font-mono text-[13px] text-wm-muted hover:text-wm-text">
            <span aria-hidden className="text-wm-green">⏺</span>
            <span className="font-semibold text-wm-text">{d.name}</span>
            {d.input ? <span className="truncate text-wm-subtle">{d.input.split("\n").slice(0, 3).join(" ").slice(0, 120)}</span> : null}
          </summary>
          <div className="grid gap-1 border-t border-wm-border p-2">
            {d.input ? <pre className="max-h-64 overflow-auto font-mono text-[13px] leading-relaxed whitespace-pre-wrap text-wm-muted">{d.input}</pre> : null}
            {d.result !== null ? (
              <pre className="max-h-64 overflow-auto border-l-2 border-wm-border-strong pl-2 font-mono text-[13px] leading-relaxed whitespace-pre-wrap">{d.result}</pre>
            ) : null}
          </div>
        </details>
      );
    case "status":
      return (
        <p data-role="status" className="ml-5 font-mono text-[13px] text-wm-subtle">
          <span aria-hidden>⎿ </span>
          <span>{d.text}</span>
        </p>
      );
    case "error":
      return (
        <p data-role="error" className="ml-5 rounded border border-wm-red/80 bg-wm-red-dim px-2 py-1 font-mono text-[13px] whitespace-pre-wrap text-wm-red">
          {d.text}
        </p>
      );
    case "system":
      return (
        <p data-role="system" className="flex items-center gap-2 font-mono text-xs text-wm-subtle">
          <span aria-hidden className="h-px flex-1 bg-wm-border" />
          <span>{d.text}</span>
          <span aria-hidden className="h-px flex-1 bg-wm-border" />
        </p>
      );
    case "event":
      return (
        <div data-role="event" className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded border border-wm-amber/60 bg-wm-amber-dim px-3 py-1.5 font-mono text-[13px]">
          <span aria-hidden className="text-wm-amber">⚑</span>
          <span className="text-wm-amber">{d.event.replace(/[._]/g, " ")}</span>
          {d.jobId ? (
            <Link href={jobHref(d.jobId)} translate="no" className="break-all text-wm-text underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text">
              {[d.repo, d.title].filter(Boolean).join(" · ") || d.jobId}
            </Link>
          ) : null}
          {d.state ? <span className="text-wm-subtle">{stateLabel(d.state)}</span> : null}
          {d.text ? <span className="basis-full whitespace-pre-wrap text-wm-muted">{d.text}</span> : null}
          <time dateTime={at} className="ml-auto text-xs text-wm-subtle">{shortTime(at)}</time>
        </div>
      );
  }
}

