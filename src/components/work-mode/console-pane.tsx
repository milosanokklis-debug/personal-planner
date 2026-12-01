"use client";

import * as React from "react";
import Link from "next/link";
import { Maximize2, RotateCcw, Square } from "lucide-react";
import type { Console } from "@ops-hub/client";
import { useAttachments } from "@/components/attachments/attachment-picker";
import type { Lane } from "@/lib/ops/lane";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import { mergeMessages, pollDelay, type ConsoleEntry } from "@/lib/ops/console-view";
import { BUTTON, postJson } from "./bits";
import { Composer, Transcript } from "./transcript";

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

      <Transcript messages={messages} label="Console transcript" unavailable={initial === null && messages.length === 0 ? "The console could not be loaded from the hub. Retrying…" : null}
        empty="No messages yet. The console also speaks up when a job in this lane changes." />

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
        <Composer id="console-text" label={`Message to the ${lane} console`} mic={`the ${lane} console message`} value={text} onChange={setText}
          onSend={() => void send()} sending={sending} canSend={canSend} error={error} files={files}
          placeholder="Ask about a job, or tell the console what to do (Enter sends, Shift+Enter adds a line)…" />
      </div>
    </section>
  );
}
