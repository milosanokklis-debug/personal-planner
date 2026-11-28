"use client";

import * as React from "react";
import { Mic } from "lucide-react";
import { AttachmentDropZone, AttachmentLinks, AttachmentPicker, useAttachments } from "@/components/attachments/attachment-picker";
import { Button } from "@/components/ui/button";
import { stateLabel, type ChatMessage } from "@/lib/ops/chat-shape";
import { usePoll } from "./use-poll";

type Quick = { text: string; items: { type: string; id: string; title: string; start_at?: string; due_at?: string | null }[] };
type Recognition = {
  lang: string; interimResults: boolean; start: () => void; stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
};

/** Browser dictation where the browser offers it (Chrome, Edge, Safari); the text box also takes the OS dictation. */
const speechCtor = () => {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => Recognition) | undefined;
};

const noSubscribe = () => () => {};

function useDictation(onText: (t: string) => void, onError: (m: string) => void) {
  const [on, setOn] = React.useState(false);
  // false on the server and during hydration, so both renders match
  const supported = React.useSyncExternalStore(noSubscribe, () => !!speechCtor(), () => false);
  const rec = React.useRef<Recognition | null>(null);
  React.useEffect(() => () => rec.current?.stop(), []);
  const toggle = () => {
    if (on) return rec.current?.stop();
    const Ctor = speechCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "en-US";
    r.interimResults = false;
    r.onresult = (e) => onText(Array.from(e.results).map((x) => x[0]?.transcript ?? "").join(" "));
    r.onend = () => setOn(false);
    r.onerror = (e) => {
      setOn(false);
      onError(e.error === "not-allowed" ? "Microphone access was refused." : "Dictation stopped.");
    };
    rec.current = r;
    try {
      r.start();
      setOn(true);
    } catch {
      setOn(false);
    }
  };
  return { supported, on, toggle };
}

const VISIBLE = 6;
const EXPANDED_KEY = "concierge-chat-expanded";
const expandedEvent = "concierge-chat-expanded-change";
const subscribeExpanded = (cb: () => void) => {
  window.addEventListener(expandedEvent, cb);
  return () => window.removeEventListener(expandedEvent, cb);
};
const readExpanded = () => { try { return sessionStorage.getItem(EXPANDED_KEY) === "1"; } catch { return false; } };
const writeExpanded = (on: boolean) => {
  try { if (on) sessionStorage.setItem(EXPANDED_KEY, "1"); else sessionStorage.removeItem(EXPANDED_KEY); } catch { /* storage blocked: state is not kept */ }
  window.dispatchEvent(new Event(expandedEvent));
};

/** Over about 12 lines (or very long) is clamped, with a toggle. The full text stays in the page. */
const isLong = (t: string) => t.split("\n").length > 12 || t.length > 900;

function Bubble({ text, className }: { text: string; className: string }) {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();
  const long = isLong(text);
  return (
    <div className={`flex max-w-full flex-col gap-1 ${className.includes("self-end") ? "self-end" : "self-start"}`}>
      <p id={id} className={`whitespace-pre-line ${className} ${long && !open ? "line-clamp-[12]" : ""}`}>{text}</p>
      {long ? <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} className="self-start text-sm text-accent underline">{open ? "Show less" : "Show more"}</button> : null}
    </div>
  );
}

export function ChatPanel({ configured, initial }: { configured: boolean; initial: ChatMessage[] }) {
  const { data: messages, reload } = usePoll<ChatMessage[]>("/api/ops/chat", "messages", initial, 10_000);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [quick, setQuick] = React.useState<Quick | null>(null);
  const expanded = React.useSyncExternalStore(subscribeExpanded, readExpanded, () => false);
  const [confirming, setConfirming] = React.useState(false);
  const [cleared, setCleared] = React.useState(false);
  const [hidden, setHidden] = React.useState(false);
  const clearBtn = React.useRef<HTMLButtonElement>(null);
  const confirmBtn = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => { if (confirming) confirmBtn.current?.focus(); }, [confirming]);
  const cancelClear = () => { setConfirming(false); setTimeout(() => clearBtn.current?.focus(), 0); };
  const doClear = async () => {
    setError(null);
    try {
      const res = await fetch("/api/ops/chat/clear", { method: "POST" });
      if (!res.ok) throw new Error();
    } catch {
      setError("Could not clear the chat.");
      return;
    }
    setConfirming(false);
    setHidden(true);
    writeExpanded(false);
    setCleared(true);
    setTimeout(() => clearBtn.current?.focus(), 0);
    await reload();
    setHidden(false);
  };
  const dictation = useDictation((t) => setText((x) => (x ? `${x} ${t}` : t)), setError);
  // One client id per message: a retry after a lost answer reuses it, so the server stores and sends it once.
  const pendingId = React.useRef<string | null>(null);
  const files = useAttachments({ scope: "concierge", onChange: () => { pendingId.current = null; } });
  const canSend = !busy && !files.busy && (!!text.trim() || files.ids.length > 0);

  const all = hidden ? [] : messages;
  const older = Math.max(0, all.length - VISIBLE);
  const shown = expanded ? all : all.slice(older);

  const send = async () => {
    const body = text.trim();
    if (!canSend) return;
    setBusy(true);
    setError(null);
    setCleared(false);
    try {
      pendingId.current ??= crypto.randomUUID();
      const res = await fetch("/api/ops/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: pendingId.current, text: body, ...(files.ids.length ? { attachments: files.ids } : {}) }) });
      if (!res.ok && res.status !== 202) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Send failed (${res.status})`);
        return;
      }
      pendingId.current = null;
      setText("");
      files.clear();
      await reload();
    } catch {
      setError("The planner did not answer; your text is still in the box.");
    } finally {
      setBusy(false);
    }
  };
  const ask = async (which: "today" | "next" | "due") => {
    setError(null);
    const res = await fetch(`/api/ops/quick/${which}`, { cache: "no-store" }).catch(() => null);
    const b = res ? ((await res.json().catch(() => null)) as (Quick & { error?: string }) | null) : null;
    if (!res?.ok || !b) return setError(b?.error === "hub_not_configured" ? "Hub not configured" : "Hub unavailable");
    setQuick(b);
  };

  return (
    <section aria-label="Concierge chat" className="flex flex-col gap-4">
      {!configured ? <p role="status" className="rounded-md border border-border px-3 py-2 text-sm">The concierge is not configured (CONCIERGE_URL). Messages are kept and sent once it is.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">Quick answers:</span>
        <Button size="sm" variant="outline" onClick={() => void ask("today")}>Today</Button>
        <Button size="sm" variant="outline" onClick={() => void ask("next")}>Next</Button>
        <Button size="sm" variant="outline" onClick={() => void ask("due")}>Due soon</Button>
      </div>
      {quick ? (
        <div role="status" className="rounded-xl border border-border bg-surface p-3 text-sm">
          <p className="font-medium">{quick.text}</p>
          {quick.items.length ? <ul className="mt-1 list-disc pl-5">{quick.items.map((i) => <li key={`${i.type}-${i.id}`}>{i.title}</li>)}</ul> : null}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {older > 0 ? (
          <button type="button" aria-expanded={expanded} aria-controls="chat-messages" onClick={() => writeExpanded(!expanded)} className="text-sm text-accent underline">
            {expanded ? "Hide earlier" : `Show earlier (${older})`}
          </button>
        ) : null}
        <Button ref={clearBtn} size="sm" variant="outline" className="ml-auto" disabled={busy} onClick={() => setConfirming(true)}>Clear chat</Button>
      </div>
      {confirming ? (
        <div role="group" aria-label="Confirm clear chat" onKeyDown={(e) => { if (e.key === "Escape") cancelClear(); }} className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3 text-sm">
          <p>Start a fresh conversation? Old messages are archived; unsent ones still go. A job waiting for your yes must be asked for again.</p>
          <div className="flex gap-2">
            <Button ref={confirmBtn} size="sm" onClick={() => void doClear()}>Clear</Button>
            <Button size="sm" variant="outline" onClick={cancelClear}>Cancel</Button>
          </div>
        </div>
      ) : null}
      <p role="status" className="sr-only">{cleared ? "Chat cleared" : ""}</p>
      <ol id="chat-messages" aria-label="Messages" className="flex flex-col gap-3">
        {shown.map((m) => {
          const label = stateLabel(m);
          return (
          <li key={m.id} className="flex flex-col gap-1">
            {m.text ? <Bubble text={m.text} className="self-end rounded-xl bg-accent/10 px-3 py-2" /> : null}
            <AttachmentLinks items={m.attachments} className="self-end" />
            {label ? <p className="self-end text-xs text-muted">{label}</p> : null}
            {m.reply ? <Bubble text={m.reply} className="self-start rounded-xl border border-border bg-surface px-3 py-2" /> : null}
          </li>
          );
        })}
      </ol>
      <AttachmentDropZone attachments={files}>
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label htmlFor="chat-text" className="sr-only">Message to the concierge</label>
          <textarea id="chat-text" rows={3} maxLength={4000} value={text} onChange={(e) => { setText(e.target.value); pendingId.current = null; }}
            className="rounded-md border border-border bg-background px-3 py-2" placeholder="Type or dictate a message, or drop files here" />
          <AttachmentPicker attachments={files} disabled={busy} />
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!canSend}>{files.busy ? "Uploading…" : "Send"}</Button>
            {dictation.supported ? (
              <Button type="button" variant="outline" aria-pressed={dictation.on} onClick={dictation.toggle}>
                <Mic aria-hidden /> {dictation.on ? "Stop dictation" : "Dictate"}
              </Button>
            ) : null}
            {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
          </div>
        </form>
      </AttachmentDropZone>
    </section>
  );
}
