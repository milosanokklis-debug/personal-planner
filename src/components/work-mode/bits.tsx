"use client";

import * as React from "react";
import { Mic, MicOff } from "lucide-react";
import type { JobState } from "@ops-hub/client";
import { TZ, type ProjectStatus } from "@/lib/ops/work-mode-stats";
import { useDictation } from "./use-dictation";

/** Small shared pieces of the Work Mode console UI. */

const STATUS: Record<ProjectStatus, { label: string; cls: string }> = {
  needs_you: { label: "Needs you", cls: "bg-wm-amber" },
  running: { label: "Running", cls: "bg-wm-green" },
  review: { label: "In review", cls: "bg-wm-blue" },
  idle: { label: "Idle", cls: "bg-wm-subtle" },
  done: { label: "Done", cls: "bg-wm-dot-off ring-1 ring-wm-border-strong" },
};

const STATE_STATUS: Record<JobState, ProjectStatus> = {
  draft: "idle", ready: "running", claimed: "running", qualifying: "running", approved: "running", building: "running", running: "running",
  questions: "needs_you", needs_answers: "needs_you", awaiting_approval: "needs_you", review: "review", done: "done", failed: "done", dead: "done",
};

export const stateLabel = (s: JobState) => s.replaceAll("_", " ");

/** A coloured dot with its meaning as the accessible name (colour is never the only cue: the label is). */
export function StatusDot({ status, state }: { status?: ProjectStatus; state?: JobState }) {
  const s = STATUS[status ?? (state ? STATE_STATUS[state] : "idle")];
  const label = state ? stateLabel(state) : s.label;
  const failed = state === "failed" || state === "dead";
  return (
    <span role="img" aria-label={label} title={label}
      className={`inline-block size-2 shrink-0 rounded-full ${failed ? "bg-wm-red" : s.cls}`} />
  );
}

/** Times in the planner's time zone, so the server render and the browser agree. */
export const shortTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
export const shortDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** Appends a dictated phrase to a text value. */
export const appendPhrase = (v: string, t: string) => (v.trim() ? `${v.trimEnd()} ${t}` : t);

/** Mic toggle for one text input; renders nothing where the browser has no Web Speech. */
export function MicButton({ onText }: { onText: (t: string) => void }) {
  const d = useDictation(onText);
  if (!d.supported) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={d.toggle} aria-pressed={d.listening} aria-label={d.listening ? "Stop dictation" : "Start dictation"}
        title={d.listening ? "Stop dictation (Esc)" : "Dictate"}
        className={`grid size-7 place-items-center rounded border focus-visible:outline-2 focus-visible:outline-wm-blue ${
          d.listening ? "border-wm-red bg-wm-red-dim text-wm-red" : "border-wm-border text-wm-muted hover:border-wm-border-strong hover:text-wm-text"}`}>
        {d.listening ? <MicOff aria-hidden className="size-3.5" /> : <Mic aria-hidden className="size-3.5" />}
      </button>
      {d.interim ? <span className="max-w-48 truncate text-xs text-wm-subtle italic" aria-live="polite">{d.interim}</span> : null}
      {d.error ? <span role="alert" className="text-xs text-wm-red">{d.error}</span> : null}
    </span>
  );
}

type FieldProps = {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hideLabel?: boolean;
  rows?: number;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  name?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLTextAreaElement>;
};

const INPUT = "w-full rounded border border-wm-border bg-wm-backdrop px-2.5 py-1.5 text-[13px] text-wm-text placeholder:text-wm-subtle focus-visible:border-wm-blue focus-visible:outline-none";

/** A labelled text input or textarea with its mic button. */
export function DictationField({ label, value, onChange, hideLabel, rows = 3, multiline = true, placeholder, maxLength, required, name, onKeyDown }: FieldProps) {
  const id = React.useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : "font-mono text-[11px] tracking-wide text-wm-muted uppercase"}>{label}</label>
      <div className="flex items-start gap-2">
        {multiline ? (
          <textarea id={id} name={name} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={onKeyDown}
            placeholder={placeholder} maxLength={maxLength} required={required} className={`${INPUT} resize-y`} />
        ) : (
          <input id={id} name={name} type="text" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
            maxLength={maxLength} required={required} className={INPUT} />
        )}
        <MicButton onText={(t) => onChange(appendPhrase(value, t))} />
      </div>
    </div>
  );
}

export const BUTTON =
  "inline-flex h-7 items-center gap-1.5 rounded border border-wm-border px-2.5 font-mono text-xs text-wm-text hover:border-wm-border-strong hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue disabled:opacity-50";
export const BUTTON_PRIMARY =
  "inline-flex h-7 items-center gap-1.5 rounded bg-wm-text px-3 font-mono text-xs font-semibold text-wm-backdrop hover:bg-wm-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue disabled:opacity-50";

/** POST JSON to a same-origin route; the parsed body, or an error message. */
export async function postJson<T>(url: string, body: unknown = {}): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const b = (await res.json().catch(() => ({}))) as T & { error?: string };
    return res.ok ? { ok: true, value: b } : { ok: false, error: hubError(b.error, res.status) };
  } catch {
    return { ok: false, error: "The planner did not answer." };
  }
}

export function hubError(e: string | undefined, status: number): string {
  if (e === "hub_not_configured") return "The hub is not configured.";
  if (e === "hub_unavailable") return "The hub is unavailable.";
  if (e === "hub_unauthorized") return "The hub refused the planner.";
  return e ? `Failed: ${e}` : `Failed (${status}).`;
}
