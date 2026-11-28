"use client";

import * as React from "react";
import { ArrowUp, Mic, MicOff, RotateCw } from "lucide-react";
import { AttachButton, AttachmentChips, AttachmentDropZone, AttachmentLinks, useAttachments } from "@/components/attachments/attachment-picker";
import type { Lane } from "@/lib/ops/lane";
import type { ThreadMessage } from "@/lib/ops/thread-shape";
import { cn } from "@/lib/utils";
import { useDictation } from "./use-dictation";

type Local = Omit<ThreadMessage, "state"> & { state: ThreadMessage["state"] | "sending" | "unsent" };
const fileIds = (m: Local) => m.attachments?.map((a) => a.id) ?? [];

const STATE_TEXT: Partial<Record<Local["state"], string>> = {
  sending: "Sending…",
  queued: "Queued: sent when the concierge is back",
  failed: "Not delivered",
  unsent: "Not sent",
};

const SUGGESTIONS: Record<Lane, string[]> = {
  work: ["What's the status?", "Summarize the open PRs", "What is blocking this?", "Plan the next step"],
  personal: ["What's due today?", "What's overdue?", "Plan my evening"],
};

async function fetchThread(qs: string): Promise<ThreadMessage[] | null> {
  const res = await fetch(`/api/ops/threads?${qs}`, { cache: "no-store" }).catch(() => null);
  const b = res?.ok ? ((await res.json().catch(() => null)) as { messages?: ThreadMessage[] } | null) : null;
  return b?.messages ?? null;
}

const query = (lane: Lane, project: string | null) => `lane=${lane}${project ? `&project=${encodeURIComponent(project)}` : ""}`;

/**
 * One scoped concierge thread (a project's, or the personal one): the messages, suggestion chips and the message box
 * with dictation. A message shows at once as "sending" with its client id, then takes the server's state; a retry
 * reuses the id, so it is stored and sent once.
 */
export function Thread({ lane, project, configured }: { lane: Lane; project: string | null; configured: boolean }) {
  const ready = lane === "personal" || !!project;
  const [messages, setMessages] = React.useState<Local[] | null>(ready ? null : []);
  const [text, setText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const box = React.useRef<HTMLTextAreaElement>(null);
  const end = React.useRef<HTMLDivElement>(null);
  const dictation = useDictation((t) => setText((x) => (x.trim() ? `${x.trimEnd()} ${t}` : t)));
  const qs = query(lane, project);
  const uid = React.useId();
  const files = useAttachments(lane === "work" ? { scope: "project", project } : { scope: "personal" });

  // Server messages, plus ours still on the way (not stored on the server yet).
  const merge = React.useCallback((server: ThreadMessage[] | null) => {
    setMessages((m) => (server ? [...server, ...(m ?? []).filter((x) => (x.state === "sending" || x.state === "unsent") && !server.some((s) => s.id === x.id))] : m ?? []));
  }, []);

  React.useEffect(() => {
    if (!ready) return;
    let live = true;
    void fetchThread(qs).then((server) => live && merge(server));
    return () => {
      live = false;
    };
  }, [qs, ready, merge]);
  // While something is queued, look again every 15 s.
  const waiting = messages?.some((m) => m.state === "queued");
  React.useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void fetchThread(qs).then((server) => server && merge(server)), 15_000);
    return () => clearInterval(t);
  }, [waiting, qs, merge]);
  React.useEffect(() => {
    end.current?.scrollIntoView?.({ block: "end" });
  }, [messages?.length]);

  const deliver = async (m: Local) => {
    setMessages((list) => (list ?? []).map((x) => (x.id === m.id ? { ...x, state: "sending" } : x)));
    try {
      const res = await fetch("/api/ops/threads", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: m.id, text: m.text, lane, ...(project ? { project } : {}), ...(fileIds(m).length ? { attachments: fileIds(m) } : {}) }),
      });
      const b = (await res.json().catch(() => ({}))) as { message?: ThreadMessage; error?: string };
      if (b.message) {
        setMessages((list) => (list ?? []).map((x) => (x.id === m.id ? b.message! : x)));
        return;
      }
      setError(b.error ?? `Send failed (${res.status})`);
    } catch {
      setError("The planner did not answer. Retry when you are back online.");
    }
    setMessages((list) => (list ?? []).map((x) => (x.id === m.id ? { ...x, state: "unsent" } : x)));
  };

  const send = () => {
    const body = text.trim();
    if ((!body && !files.ids.length) || files.busy || !ready) return;
    dictation.stop();
    setError(null);
    const attachments = files.items.filter((f) => f.status === "done").map((f) => ({ id: f.id!, name: f.name, size: f.size, mime: "" }));
    const m: Local = { id: crypto.randomUUID(), lane, project, text: body, state: "sending", reply: null, created_at: new Date().toISOString(), sent_at: null, last_error: null, attachments };
    setMessages((list) => [...(list ?? []), m]);
    setText("");
    files.clear();
    void deliver(m);
  };

  const listening = dictation.listening;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {!configured ? (
        <p role="status" className="rounded-md border border-wm-border bg-wm-card px-3 py-2 text-xs text-wm-muted">The concierge is not configured yet. Messages are kept and sent once it is.</p>
      ) : null}
      {ready && messages?.length === 0 ? (
        <div className="flex flex-wrap justify-center gap-2" aria-label="Suggestions">
          {SUGGESTIONS[lane].map((s) => (
            <button key={s} type="button" onClick={() => { setText(s); box.current?.focus(); }}
              className="inline-flex h-8 items-center rounded-md border border-wm-border bg-wm-card px-2.5 text-sm text-wm-text transition-colors hover:border-wm-border-strong focus-visible:outline-2 focus-visible:outline-wm-blue">
              {s}
            </button>
          ))}
        </div>
      ) : null}
      <ol aria-label="Messages" aria-live="polite" className="flex flex-col gap-3">
        {messages === null ? (
          <li aria-hidden="true" className="flex flex-col gap-2">
            <span className="ml-auto h-9 w-40 animate-pulse rounded-xl bg-wm-card-2 motion-reduce:animate-none" />
            <span className="h-14 w-56 animate-pulse rounded-xl bg-wm-card-2 motion-reduce:animate-none" />
          </li>
        ) : messages.map((m) => (
          <li key={m.id} className="flex flex-col gap-1 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1">
            {m.text ? <p className={cn("max-w-[85%] self-end whitespace-pre-line rounded-xl rounded-br-sm bg-wm-blue px-3 py-2 text-md text-white", m.state === "sending" && "opacity-70")}>{m.text}</p> : null}
            <AttachmentLinks items={m.attachments} tone="wm" className="max-w-[85%] self-end" />
            {STATE_TEXT[m.state] ? (
              <p className="flex items-center gap-1.5 self-end text-2xs text-wm-subtle">
                {STATE_TEXT[m.state]}
                {m.state === "unsent" ? (
                  <button type="button" onClick={() => void deliver(m)} className="inline-flex items-center gap-1 text-wm-blue hover:underline focus-visible:outline-2 focus-visible:outline-wm-blue">
                    <RotateCw className="size-3" aria-hidden="true" />Retry
                  </button>
                ) : null}
              </p>
            ) : null}
            {m.reply ? <p className="max-w-[90%] self-start whitespace-pre-line rounded-xl rounded-bl-sm border border-wm-border bg-wm-card px-3 py-2 text-md text-wm-text">{m.reply}</p> : null}
          </li>
        ))}
      </ol>
      <div ref={end} />
      <AttachmentDropZone attachments={files} disabled={!ready} tone="wm" className="sticky bottom-0 mt-auto rounded-xl">
      <form
        className="rounded-xl border border-wm-border bg-wm-card p-3 focus-within:border-wm-border-strong"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={`${uid}-msg`} className="sr-only">{project ? `Message about ${project}` : lane === "work" ? "Message" : "Message to the personal agent"}</label>
        <textarea
          id={`${uid}-msg`}
          ref={box}
          rows={3}
          maxLength={4000}
          disabled={!ready}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={ready ? "How can I help you today?" : "Select a project to start its thread"}
          className="w-full resize-none bg-transparent text-md text-wm-text outline-none placeholder:text-wm-subtle disabled:cursor-not-allowed"
        />
        {dictation.interim ? <p aria-live="polite" className="text-md italic text-wm-subtle">{dictation.interim}</p> : null}
        <AttachmentChips attachments={files} tone="wm" />
        <div className="mt-1 flex items-center gap-2">
          <AttachButton attachments={files} disabled={!ready} tone="wm" />
          <button
            type="button"
            onClick={dictation.toggle}
            disabled={!dictation.supported || !ready}
            aria-pressed={listening}
            aria-label={listening ? "Stop dictation" : "Dictate"}
            aria-describedby={!dictation.supported ? `${uid}-mic` : undefined}
            title={!dictation.supported ? "Voice input isn't supported in this browser" : listening ? "Stop dictation (Esc)" : "Dictate"}
            className={cn(
              "relative grid size-8 place-items-center rounded-full border border-wm-border text-wm-muted transition-colors hover:text-wm-text focus-visible:outline-2 focus-visible:outline-wm-blue disabled:cursor-not-allowed disabled:opacity-50",
              listening && "border-wm-red bg-wm-red-dim text-wm-red",
            )}
          >
            {listening ? <span aria-hidden="true" className="absolute inset-0 rounded-full ring-2 ring-wm-red motion-safe:animate-ping" /> : null}
            {dictation.supported ? <Mic className="size-4" aria-hidden="true" /> : <MicOff className="size-4" aria-hidden="true" />}
          </button>
          {!dictation.supported ? <span id={`${uid}-mic`} className="text-2xs text-wm-subtle">Voice input isn&apos;t supported in this browser</span>
            : listening ? <span className="text-2xs text-wm-red">Listening… Esc to stop</span> : null}
          <button
            type="submit"
            disabled={!ready || files.busy || (!text.trim() && !files.ids.length)}
            aria-label="Send"
            className="ml-auto grid size-8 place-items-center rounded-full bg-wm-blue text-white transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue disabled:opacity-40"
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
        </div>
        {dictation.error || error ? <p role="alert" className="mt-2 text-xs text-wm-red">{dictation.error ?? error}</p> : null}
      </form>
      </AttachmentDropZone>
    </div>
  );
}
