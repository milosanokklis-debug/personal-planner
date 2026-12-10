"use client";

import * as React from "react";
import Link from "next/link";
import { Eraser, Maximize2, Plus, RotateCcw, Square, X } from "lucide-react";
import type { Console } from "@ops-hub/client";
import { useAttachments } from "@/components/attachments/attachment-picker";
import type { Lane } from "@/lib/ops/lane";
import type { ConsoleSnapshot } from "@/lib/ops/console";
import { mergeMessages, pollDelay, type ConsoleEntry } from "@/lib/ops/console-view";
import { BUTTON, CONSOLE_MONO, postJson } from "./bits";
import { enterCls, useEnter } from "./motion-toggle";
import { Composer, Transcript } from "./transcript";
import { useDraft } from "./use-draft";

const BUSY: Console["state"][] = ["running", "queued", "stopping"];
const MAX_TERMINALS = 3;

/**
 * The full console's terminals (hub v3.59): a switch of up to 3 terminals, each its own chat and session. "+" opens
 * one, x closes one (not terminal 1) after a confirm, double-click or F2 renames one. Only the shown terminal polls.
 */
export function ConsoleTerminals({ lane, terminals, initial, draft }: { lane: Lane; terminals: Console[]; initial: ConsoleSnapshot | null; draft?: string }) {
  const [list, setList] = React.useState(terminals);
  const [active, setActive] = React.useState(1);
  const [switched, setSwitched] = React.useState(false);
  const show = (n: number) => {
    setSwitched(true);
    setActive(n);
  };
  const [error, setError] = React.useState<string | null>(null);
  const base = `/api/ops/console/${lane}/terminals`;

  async function open() {
    setError(null);
    const r = await postJson<Console>(base);
    if (!r.ok) return setError(r.error);
    setList((l) => [...l, r.value]);
    show(r.value.terminal);
  }

  async function close(t: Console) {
    if (!window.confirm(`Close ${t.name}? Its session is archived; the history stays.`)) return;
    setError(null);
    const r = await postJson<Console[]>(`${base}/${t.terminal}/close`);
    if (!r.ok) return setError(r.error);
    setList(r.value);
    if (active === t.terminal) show(1);
  }

  async function rename(t: Console) {
    const name = window.prompt("Name this terminal (up to 40 characters)", t.name)?.trim();
    if (!name || name === t.name) return;
    setError(null);
    const r = await postJson<Console>(`${base}/${t.terminal}`, { name });
    if (!r.ok) return setError(r.error);
    setList((l) => l.map((x) => (x.terminal === t.terminal ? r.value : x)));
  }

  return (
    <div className="flex h-full flex-col">
      <div role="group" aria-label="Terminals" className="flex min-h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-wm-border bg-wm-panel px-4 md:px-6">
        {list.map((t) => (
          <span key={t.terminal} className="flex shrink-0 items-center">
            <button type="button" aria-pressed={t.terminal === active} onClick={() => show(t.terminal)} onDoubleClick={() => void rename(t)}
              onKeyDown={(e) => e.key === "F2" && void rename(t)} title="Double-click or F2 to rename"
              className={`min-h-8 max-w-[11rem] truncate rounded-tile px-2.5 font-wm-sans text-[13px] focus-visible:outline-2 focus-visible:outline-wm-blue ${t.terminal === active ? "bg-wm-card-2 font-semibold text-wm-text" : "text-wm-muted hover:text-wm-text"}`}>
              {t.name}
            </button>
            {t.terminal !== 1 ? (
              <button type="button" aria-label={`Close ${t.name}`} onClick={() => void close(t)}
                className="grid size-8 place-items-center rounded-tile text-wm-subtle hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue">
                <X aria-hidden className="size-3.5" />
              </button>
            ) : null}
          </span>
        ))}
        <button type="button" aria-label="Open a terminal" title="Open a terminal" onClick={() => void open()} disabled={list.length >= MAX_TERMINALS}
          className="grid size-8 shrink-0 place-items-center rounded-tile text-wm-muted hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue disabled:opacity-40">
          <Plus aria-hidden className="size-4" />
        </button>
        {error ? <p role="alert" className="shrink-0 pl-2 font-wm-sans text-[13px] text-wm-red">{error}</p> : null}
      </div>
      <div className="min-h-0 flex-1">
        <ConsolePane key={active} lane={lane} terminal={active} initial={switched ? undefined : initial} draft={switched ? undefined : draft} />
      </div>
    </div>
  );
}

/**
 * The lane console as a Claude Code style transcript: owner prompts, console output, status
 * lines, hub events and system notes; a running indicator with Stop; Clear (hides what is shown, for this user, after
 * a reload too); and the composer. Polls ?after=<seq> about every 2 s while a turn is live, slower when idle; `initial`
 * undefined loads at once. Every message body is shown as text. `embedded`: a fixed-height window
 * under the dashboard's h1, with an h2 and a link to the full console.
 */
export function ConsolePane({ lane, terminal = 1, initial, draft, embedded }: {
  lane: Lane; terminal?: number; initial: ConsoleSnapshot | null | undefined; draft?: string; embedded?: boolean;
}) {
  const [con, setCon] = React.useState<Console | null>(initial?.console ?? null);
  const [messages, setMessages] = React.useState<ConsoleEntry[]>(initial?.messages ?? []);
  const [text, setText, clearText] = useDraft(`console:${lane}:${terminal}`, draft ?? "");
  const [sending, setSending] = React.useState(false);
  const files = useAttachments({ scope: "console" });
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState<"stop" | "reset" | "clear" | null>(null);
  const cleared = React.useRef(0);
  const url = React.useCallback((path: string, after = 0) => {
    const q = new URLSearchParams();
    if (after) q.set("after", String(after));
    if (terminal !== 1) q.set("terminal", String(terminal));
    const qs = q.toString();
    return `/api/ops/console/${lane}${path}${qs ? `?${qs}` : ""}`;
  }, [lane, terminal]);
  // The poll cursor moves only with what a poll returned: an owner message just posted can have a higher seq than an
  // event the hub logged before it, which the next poll must still fetch.
  const polledSeq = React.useRef(initial?.messages.at(-1)?.seq ?? 0);
  const stateRef = React.useRef<Console["state"]>(initial?.console.state ?? "idle");
  const loadNow = initial === undefined;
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
          const res = await fetch(url("", polledSeq.current));
          if (res.ok && alive) {
            const s = (await res.json()) as ConsoleSnapshot;
            polledSeq.current = Math.max(polledSeq.current, s.messages.at(-1)?.seq ?? 0);
            setMessages((m) => mergeMessages(m, s.messages).filter((x) => x.seq > cleared.current));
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
    schedule(loadNow ? 0 : pollDelay(stateRef.current));
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [url, loadNow]);

  async function send() {
    const t = text.trim();
    if (!canSend) return;
    setSending(true);
    setError(null);
    const r = await postJson<ConsoleEntry>(url("/messages"), files.ids.length ? { text: t, attachments: files.ids } : { text: t });
    setSending(false);
    if (!r.ok) return setError(`${r.error} Your text is still in the box.`);
    actionGen.current++;
    clearText();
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
    const r = await postJson<Console>(url(`/${path}`));
    setPending(null);
    if (!r.ok) return setError(r.error);
    actionGen.current++;
    setCon(r.value);
    stateRef.current = r.value.state;
    wake.current();
  }

  async function clear() {
    const seq = Math.max(polledSeq.current, messages.at(-1)?.seq ?? 0);
    setError(null);
    setPending("clear");
    const r = await postJson<{ cleared_seq: number }>(url("/clear"), { seq });
    setPending(null);
    if (!r.ok) return setError(r.error);
    cleared.current = r.value.cleared_seq;
    setMessages((m) => m.filter((x) => x.seq > cleared.current));
  }

  const state = con?.state ?? "idle";
  const busy = BUSY.includes(state);
  const canSend = (text.trim() !== "" || files.ids.length > 0) && !sending && !files.busy;
  const Title = embedded ? "h2" : "h1";
  // The embedded console enters with the dashboard's wrapper; only the full console animates its own transcript.
  const enter = useEnter() && !embedded;
  return (
    <section aria-labelledby="console-title" className={embedded ? "wm-console flex h-96 flex-col overflow-hidden rounded-tile border border-wm-border bg-wm-card" : "wm-console flex h-full flex-col"}>
      <header className={`flex shrink-0 items-center border-b border-wm-border ${embedded ? "min-h-12 flex-wrap gap-x-3 gap-y-1 px-4 py-1.5" : "min-h-12 gap-3 bg-wm-panel px-4 md:min-h-14 md:px-6"}`}>
        <Title id="console-title" className={`font-wm-console-sans leading-6 font-semibold whitespace-nowrap ${embedded ? "text-[14px]" : "text-[15px]"}`}>
          <span className="text-wm-subtle">❯</span> {lane} console
        </Title>
        <span className={`text-wm-subtle ${CONSOLE_MONO}`}>{con ? state : "offline"}</span>
        <button type="button" onClick={() => void clear()} disabled={pending === "clear"} title="Hide the messages shown so far (for you only; the history stays)" className={`${BUTTON} ml-auto`}>
          <Eraser aria-hidden className="size-3" /> Clear
        </button>
        <button type="button" onClick={() => act("reset")} disabled={pending === "reset"} aria-label="New conversation" className={BUTTON}>
          <RotateCcw aria-hidden className="size-3" /> New<span className="max-md:sr-only"> conversation</span>
        </button>
        {embedded ? (
          <Link href={`/ops/work-mode/console?lane=${lane}`} className={BUTTON}>
            <Maximize2 aria-hidden className="size-3" /> Open full console
          </Link>
        ) : null}
      </header>

      <Transcript variant="console" className={enterCls(enter)} padded={!embedded} messages={messages} label="Console transcript" unavailable={initial === null && messages.length === 0 ? "The console could not be loaded from the hub. Retrying…" : null}
        empty="No messages yet. The console also speaks up when a job in this lane changes." />

      <div className={`shrink-0 border-t border-wm-border bg-wm-frame pt-2 pb-3 ${embedded ? "px-4" : "px-4 md:px-6"}`}>
        <div className="max-w-[960px]">
          <div className={`flex min-h-8 items-center gap-2 ${CONSOLE_MONO}`}>
            <p role="status" className="flex min-w-0 items-center gap-2">
              {busy ? (
                <>
                  <span aria-hidden className="wm-breathe text-wm-amber">✻</span>
                  <span className="text-wm-amber">{state === "stopping" ? "Stopping…" : state === "queued" ? "Waiting for the PC…" : "Working…"}</span>
                  {con?.status ? <span className="truncate text-wm-muted">{con.status}</span> : null}
                </>
              ) : state === "error" ? (
                <span className="font-wm-console-sans text-wm-red">The last turn ended with an error. Send a message to try again.</span>
              ) : null}
            </p>
            {state === "running" || state === "queued" ? (
              <button type="button" onClick={() => act("stop")} disabled={pending === "stop"} aria-busy={pending === "stop"}
                className={`${BUTTON} ml-auto border-wm-red/80 text-wm-red`}>
                <Square aria-hidden className="size-3" /> {pending === "stop" ? "Stopping…" : "Stop"}
              </button>
            ) : null}
          </div>
          <Composer variant="console" id="console-text" label={`Message to the ${lane} console`} mic={`the ${lane} console message`} value={text} onChange={setText}
            onSend={() => void send()} sending={sending} canSend={canSend} error={error} files={files}
            placeholder="Ask about a job, or tell the console what to do (Enter sends, Shift+Enter adds a line)…" />
        </div>
      </div>
    </section>
  );
}
