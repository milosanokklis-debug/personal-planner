"use client";

import * as React from "react";
import { Mic } from "lucide-react";
import { AttachButton, AttachmentChips, AttachmentDropZone, AttachmentLinks, useAttachments } from "@/components/attachments/attachment-picker";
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

export function ChatPanel({ configured, initial }: { configured: boolean; initial: ChatMessage[] }) {
  const { data: messages, reload } = usePoll<ChatMessage[]>("/api/ops/chat", "messages", initial, 10_000);
  const [text, setText] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [quick, setQuick] = React.useState<Quick | null>(null);
  const dictation = useDictation((t) => setText((x) => (x ? `${x} ${t}` : t)), setError);
  // One client id per message: a retry after a lost answer reuses it, so the server stores and sends it once.
  const pendingId = React.useRef<string | null>(null);
  const files = useAttachments({ scope: "concierge", onChange: () => { pendingId.current = null; } });
  const canSend = !busy && !files.busy && (!!text.trim() || files.ids.length > 0);

  const send = async () => {
    const body = text.trim();
    if (!canSend) return;
    setBusy(true);
    setError(null);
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
      <ol aria-label="Messages" className="flex flex-col gap-3">
        {messages.map((m) => {
          const label = stateLabel(m);
          return (
          <li key={m.id} className="flex flex-col gap-1">
            {m.text ? <p className="self-end rounded-xl bg-accent/10 px-3 py-2">{m.text}</p> : null}
            <AttachmentLinks items={m.attachments} className="self-end" />
            {label ? <p className="self-end text-xs text-muted">{label}</p> : null}
            {m.reply ? <p className="self-start whitespace-pre-line rounded-xl border border-border bg-surface px-3 py-2">{m.reply}</p> : null}
          </li>
          );
        })}
      </ol>
      <AttachmentDropZone attachments={files}>
        <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <label htmlFor="chat-text" className="sr-only">Message to the concierge</label>
          <textarea id="chat-text" rows={3} maxLength={4000} value={text} onChange={(e) => { setText(e.target.value); pendingId.current = null; }}
            className="rounded-md border border-border bg-background px-3 py-2" placeholder="Type or dictate a message, or drop files here" />
          <AttachmentChips attachments={files} />
          <div className="flex items-center gap-2">
            <Button type="submit" disabled={!canSend}>{files.busy ? "Uploading…" : "Send"}</Button>
            <AttachButton attachments={files} disabled={busy} />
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
