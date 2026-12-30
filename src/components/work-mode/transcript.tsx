"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp } from "lucide-react";
import { AttachmentDropZone, AttachmentLinks, AttachmentPicker, type Attachments } from "@/components/attachments/attachment-picker";
import { ChatImages } from "@/components/attachments/chat-images";
import type { Attachment } from "@/lib/attachments/shared";
import { isDetach } from "@/lib/ops/concierge-route";
import { displayOf, type Display, type TranscriptMessage } from "@/lib/ops/console-view";
import { BODY, CONSOLE_BODY, CONSOLE_MONO, FIELD_BORDER, MONO, appendPhrase, stateLabel } from "./bits";
import { When, useTimes } from "./display";
import { MicButton, WmButton } from "./controls";
import { jobHref } from "./shell";

type Variant = "default" | "console";

/**
 * A Claude Code style transcript: owner prompts, output, status lines, hub events and system
 * notes, following new output while scrolled to the bottom. Every body is shown as text. Used by the lane console and
 * a PLAN job's Qualifier chat.
 */
export function Transcript({ messages, label, empty, unavailable, loading = false, className = "", padded = false, variant = "default" }: {
  messages: TranscriptMessage[]; label: string; empty: string; unavailable: string | null; className?: string;
  /** The history is still loading: a busy status instead of the empty line. */
  loading?: boolean;
  /** The full-page console: wider gutters from md. */
  padded?: boolean;
  /** "console": Claude-style system sans, compact spacing (the lane console). */
  variant?: Variant;
}) {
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
    <div className={`relative min-h-0 flex-1 ${className}`}>
    <div ref={box} role="log" aria-label={label} tabIndex={0} className={`h-full overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-wm-blue ${padded ? "px-4 py-4 md:px-6" : "px-4 py-3"}`}
      onScroll={(e) => {
        const b = e.currentTarget;
        setPin(b.scrollHeight - b.scrollTop - b.clientHeight <= 24);
      }}>
      {unavailable ? <p className="text-[13px] leading-5 text-wm-amber">{unavailable}</p> : null}
      {loading && messages.length === 0 ? <p role="status" aria-busy="true" className="text-md leading-5 text-wm-subtle">Loading messages…</p> : null}
      {empty && !unavailable && !loading && messages.length === 0 ? <p className="text-md leading-5 text-wm-subtle">{empty}</p> : null}
      <ol className={`grid max-w-[960px] ${variant === "console" ? "gap-2.5" : "gap-3.5"}`}>
        {messages.map((m) => {
          const d = displayOf(m);
          return d ? (
            <li key={m.seq}>
              {m.tag ? <p data-role="tag" className={`mb-0.5 text-wm-subtle ${variant === "console" ? CONSOLE_MONO : MONO}`}>{m.tag}</p> : null}
              <Entry d={d} at={m.created_at} files={m.attachments} variant={variant} />
            </li>
          ) : null;
        })}
      </ol>
    </div>
    {isPinned ? null : (
      <WmButton className="absolute right-4 bottom-3 bg-wm-card shadow"
        onClick={() => {
          setPin(true);
          if (box.current) box.current.scrollTop = box.current.scrollHeight;
        }}>
        <ArrowDown aria-hidden className="size-4" /> Jump to bottom
      </WmButton>
    )}
    </div>
  );
}


function Stamp({ at, className }: { at: string; className: string }) {
  const { fullDateTime } = useTimes();
  return <time dateTime={at} title={fullDateTime(at)} className={className}><When at={at} /></time>;
}

function Entry({ d, at, files, variant }: { d: Display; at: string; files?: Attachment[]; variant: Variant }) {
  const c = variant === "console";
  const body = c ? CONSOLE_BODY : BODY;
  const mono = c ? CONSOLE_MONO : MONO;
  switch (d.type) {
    case "owner":
      return (
        <div data-role="owner" className={`flex gap-2 rounded-tile border-l-2 border-wm-lane bg-wm-card ${c ? "px-3 py-2" : "px-3 py-2.5"}`}>
          <span aria-hidden className={`text-wm-lane ${body}`}>❯</span>
          <div className="min-w-0 flex-1">
            <p className={`break-words whitespace-pre-wrap ${body}`}>{d.text}</p>
            <AttachmentLinks items={files} tone="wm" className="mt-1.5 justify-start" />
          </div>
          <Stamp at={at} className={`shrink-0 text-xs ${c ? "" : "leading-[22px] "}text-wm-subtle ${mono}`} />
        </div>
      );
    case "text":
      return (
        <div data-role="text" className="flex gap-2 pl-1">
          <span aria-hidden className={`text-wm-text ${body}`}>⏺</span>
          <div className="min-w-0 flex-1">
            <p className={`break-words whitespace-pre-wrap ${body}`}>{d.text}</p>
            <ChatImages images={files} />
          </div>
          <Stamp at={at} className={`shrink-0 text-xs ${c ? "" : "leading-[22px] "}text-wm-subtle ${mono}`} />
        </div>
      );
    case "status":
      return (
        <p data-role="status" className={`ml-5 ${c ? "" : "text-sm leading-5 "}text-wm-subtle ${mono}`}>
          <span aria-hidden>⎿ </span>
          <span>{d.text}</span>
        </p>
      );
    case "error":
      return (
        <p data-role="error" className={`ml-5 rounded-tile border border-wm-red/80 bg-wm-red-dim px-2 py-1 ${c ? "" : "text-sm leading-5 "}whitespace-pre-wrap text-wm-red ${mono}`}>
          {d.text}
        </p>
      );
    case "system":
      return (
        <p data-role="system" className={`flex items-center gap-2 ${c ? "" : "text-xs leading-4 "}text-wm-subtle ${mono}`}>
          <span aria-hidden className="h-px flex-1 bg-wm-border" />
          <span>{d.text}</span>
          <span aria-hidden className="h-px flex-1 bg-wm-border" />
        </p>
      );
    case "event":
      return (
        <div data-role="event" className={`flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-tile border border-wm-amber/60 bg-wm-amber-dim px-3 py-1.5 ${c ? "" : "text-sm leading-5 "}${mono}`}>
          <span aria-hidden className="text-wm-amber">⚑</span>
          <span className="text-wm-amber">{d.event.replace(/[._]/g, " ")}</span>
          {d.jobId ? (
            <Link href={jobHref(d.jobId)} translate="no" className="break-all text-wm-text underline decoration-wm-border-strong underline-offset-2 hover:decoration-wm-text">
              {[d.repo, d.title].filter(Boolean).join(" · ") || d.jobId}
            </Link>
          ) : null}
          {d.state ? <span className="text-wm-subtle">{stateLabel(d.state)}</span> : null}
          {d.text ? <span className="basis-full whitespace-pre-wrap text-wm-muted">{d.text}</span> : null}
          <Stamp at={at} className="ml-auto text-xs text-wm-subtle" />
        </div>
      );
  }
}

/**
 * The composer: Enter sends, Shift+Enter adds a line; dictation appends. `canSend` is the caller's (text or files,
 * nothing pending). `files`: attachments, with a picker and a drop zone. `disabled` makes it read-only. `onDetach`
 * runs when "back to concierge" is dictated: the phrase stays out of the text and unsent text is not sent.
 */
export function Composer({ id, label, mic, value, onChange, onSend, sending, canSend, error, placeholder, files, disabled, onDetach, variant = "default" }: {
  id: string; label: string; mic: string; value: string; onChange: React.Dispatch<React.SetStateAction<string>>; onSend: () => void; sending: boolean;
  canSend: boolean; error: string | null; placeholder: string; files?: Attachments; disabled?: boolean; onDetach?: () => void; variant?: Variant;
}) {
  const c = variant === "console";
  const heard = React.useRef<"text" | "detach" | null>(null);
  const wantSend = React.useRef(false);
  // A spoken send waits for the dictated text to reach `value`, then sends like the button.
  React.useEffect(() => {
    heard.current = null;
    if (!wantSend.current) return;
    wantSend.current = false;
    if (canSend) onSend();
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- only a change of the text may trigger the send
  const spokenSend = () => {
    if (heard.current === "text") wantSend.current = true;
    else if (heard.current === "detach") heard.current = null;
    else if (canSend) onSend();
  };
  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
      }}
      className={`wm-composer relative rounded-tile border ${c ? "border-wm-border hover:border-wm-field-border focus-within:border-wm-field-border" : FIELD_BORDER} bg-wm-backdrop focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-wm-blue ${disabled ? "opacity-60" : ""}`}
    >
      {c ? null : <span aria-hidden="true" data-wm-decor="brackets" className="wm-brackets pointer-events-none absolute -inset-[4px]" />}
      <label htmlFor={id} className="sr-only">{label}</label>
      {/* raw: a bare textarea; the composer form around it draws the field edge and focus ring */}
      <textarea id={id} rows={3} value={value} maxLength={20_000} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            onSend();
          }
        }}
        name="message" placeholder={placeholder} data-wm-bare=""
        className={`block w-full resize-none bg-transparent px-3 py-2 text-base text-wm-text placeholder:text-wm-subtle focus:outline-none disabled:cursor-not-allowed ${
          c ? "min-h-20 font-wm-console-sans leading-5 md:min-h-0 md:text-[14px]" : "min-h-28 font-wm-mono font-stretch-[87.5%] md:min-h-0 md:text-sm"}`} />
      <div className="flex items-center gap-2 border-t border-wm-border px-2 py-2">
        {files ? <AttachmentPicker attachments={files} tone="wm" /> : null}
        {disabled ? null : <MicButton field={mic} onSend={spokenSend} onText={(t) => {
          if (onDetach && isDetach(t)) {
            heard.current = "detach";
            return onDetach();
          }
          heard.current = "text";
          onChange((v) => appendPhrase(v, t));
        }} />}
        {error ? <p role="alert" className="min-w-0 text-[13px] break-words text-wm-red">{error}</p> : null}
        <WmButton type="submit" variant="primary" size="icon" aria-label={sending ? "Sending…" : "Send"} busy={sending} disabled={disabled || !canSend} className="ml-auto">
          <ArrowUp aria-hidden className="size-4" />
        </WmButton>
      </div>
    </form>
  );
  return files ? <AttachmentDropZone attachments={files} tone="wm">{form}</AttachmentDropZone> : form;
}
