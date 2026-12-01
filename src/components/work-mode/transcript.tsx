"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { AttachmentDropZone, AttachmentLinks, AttachmentPicker, type Attachments } from "@/components/attachments/attachment-picker";
import type { Attachment } from "@/lib/attachments/shared";
import { displayOf, type Display, type TranscriptMessage } from "@/lib/ops/console-view";
import { BUTTON, FIELD_BORDER, MicButton, appendPhrase, shortTime, stateLabel } from "./bits";
import { jobHref } from "./shell";

/**
 * A Claude Code style transcript: owner prompts, output, collapsed tool calls, status lines, hub events and system
 * notes, following new output while scrolled to the bottom. Every body is shown as text. Used by the lane console and
 * a PLAN job's Qualifier chat.
 */
export function Transcript({ messages, label, empty, unavailable }: { messages: TranscriptMessage[]; label: string; empty: string; unavailable: string | null }) {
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
    <div ref={box} role="log" aria-label={label} className="h-full overflow-y-auto px-4 py-3"
      onScroll={(e) => {
        const b = e.currentTarget;
        setPin(b.scrollHeight - b.scrollTop - b.clientHeight <= 24);
      }}>
      {unavailable ? <p className="font-mono text-[13px] text-wm-amber">{unavailable}</p> : null}
      {!unavailable && messages.length === 0 ? <p className="font-mono text-[13px] text-wm-subtle">{empty}</p> : null}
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

/**
 * The composer: Enter sends, Shift+Enter adds a line; dictation appends. `canSend` is the caller's (text or files,
 * nothing pending). `files`: attachments, with a picker and a drop zone. `disabled` makes it read-only.
 */
export function Composer({ id, label, mic, value, onChange, onSend, sending, canSend, error, placeholder, files, disabled }: {
  id: string; label: string; mic: string; value: string; onChange: React.Dispatch<React.SetStateAction<string>>; onSend: () => void; sending: boolean;
  canSend: boolean; error: string | null; placeholder: string; files?: Attachments; disabled?: boolean;
}) {
  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
      className={`rounded border ${FIELD_BORDER} bg-wm-backdrop focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-wm-blue`}
    >
      <label htmlFor={id} className="sr-only">{label}</label>
      <textarea id={id} rows={3} value={value} maxLength={20_000} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
        name="message" placeholder={placeholder}
        className="block w-full resize-none bg-transparent px-3 py-2 font-mono text-base text-wm-text md:text-sm placeholder:text-wm-subtle focus:outline-none disabled:cursor-not-allowed" />
      <div className="flex items-center gap-2 px-2 pb-2">
        {files ? <AttachmentPicker attachments={files} tone="wm" /> : null}
        {disabled ? null : <MicButton field={mic} onText={(t) => onChange((v) => appendPhrase(v, t))} />}
        {error ? <p role="alert" className="min-w-0 text-[13px] break-words text-wm-red">{error}</p> : null}
        <button type="submit" aria-label={sending ? "Sending…" : "Send"} aria-busy={sending} disabled={disabled || !canSend}
          className="ml-auto grid size-8 place-items-center rounded bg-wm-text text-wm-backdrop hover:bg-wm-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue disabled:opacity-40">
          <ArrowUp aria-hidden className="size-4" />
        </button>
      </div>
    </form>
  );
  return files ? <AttachmentDropZone attachments={files} tone="wm">{form}</AttachmentDropZone> : form;
}
