"use client";

import * as React from "react";
import { Mic, MicOff } from "lucide-react";
import type { JobState } from "@/lib/ops/job-state";
import { TZ, type ProjectStatus } from "@/lib/ops/work-mode-stats";
import { useDictation } from "./use-dictation";

/** Small shared pieces of the Work Mode console UI. */

// A drawn mark per status, so colour is never the only cue (colour-blind and touch users).
export const STATUS: Record<ProjectStatus, { label: string; cls: string }> = {
  needs_you: { label: "Needs you", cls: "text-wm-amber" },
  running: { label: "Running", cls: "text-wm-green" },
  review: { label: "In review", cls: "text-wm-blue" },
  idle: { label: "Idle", cls: "text-wm-subtle" },
  done: { label: "Done", cls: "text-wm-subtle" },
};

export const STATE_STATUS: Record<JobState, ProjectStatus> = {
  draft: "idle", ready: "running", claimed: "running", qualifying: "running", approved: "running", building: "running", running: "running",
  questions: "needs_you", needs_answers: "needs_you", awaiting_approval: "needs_you", review: "review", done: "done", failed: "done", dead: "done", cancelled: "done",
};

type Mark = ProjectStatus | "failed" | "cancelled";
const RING = <circle cx="4" cy="4" r="3.4" />;
const MARKS: Record<Mark, React.ReactNode> = {
  needs_you: <path d="M4 .6 7.4 4 4 7.4 .6 4Z" fill="currentColor" />,
  running: <>{RING}<path d="M4 .6A3.4 3.4 0 0 0 4 7.4Z" fill="currentColor" /></>,
  review: <>{RING}<circle cx="4" cy="4" r="1.4" fill="currentColor" /></>,
  idle: RING,
  done: <path d="M1.3 4.2 3.2 6.1 6.8 1.9" strokeLinecap="round" strokeLinejoin="round" />,
  failed: <path d="M1.6 1.6 6.4 6.4M6.4 1.6 1.6 6.4" strokeLinecap="round" />,
  cancelled: <>{RING}<path d="M1.6 6.4 6.4 1.6" /></>,
};

export const stateLabel = (s: string) => s.replaceAll("_", " ");

/** A status mark with its meaning as the accessible name; `decorative` when the state is also written next to it. */
export function StatusDot({ status, state, decorative }: { status?: ProjectStatus; state?: JobState; decorative?: boolean }) {
  const key = status ?? (state ? STATE_STATUS[state] : "idle");
  const s = STATUS[key];
  const label = state ? stateLabel(state) : s.label;
  const failed = state === "failed" || state === "dead";
  const mark: Mark = failed ? "failed" : state === "cancelled" ? "cancelled" : key;
  const cls = `inline-grid size-2.5 shrink-0 place-items-center ${failed ? "text-wm-red" : s.cls} ${key === "running" ? "wm-breathe" : ""}`;
  const svg = (
    <svg aria-hidden viewBox="0 0 8 8" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="1.25">{MARKS[mark]}</svg>
  );
  if (decorative) return <span aria-hidden className={cls}>{svg}</span>;
  return <span role="img" aria-label={label} title={label} className={cls}>{svg}</span>;
}

/** Type roles (DESIGN.md §4): Archivo for words, Martian Mono for machine values. */
export const H1 = "text-[18px] leading-6 font-[650] font-stretch-75% tracking-[-0.01em] md:text-[22px] md:leading-7";
export const H2 = "text-base leading-6 font-[650] font-stretch-75%";
export { MONO } from "./dash";
/** A titled block of a Work Mode page. */
export function Section({ title, children, className = "", style }: { title: string; children: React.ReactNode; className?: string; style?: React.CSSProperties }) {
  return (
    <section className={`grid min-w-0 gap-2 ${className}`} style={style}>
      <h2 className={`text-wm-text ${H2}`}>{title}</h2>
      {children}
    </section>
  );
}
export const LABEL = "text-xs leading-4 font-medium text-wm-muted";
export const BODY = "text-body leading-[22px]";
/** The Work Mode console reads like Claude's: system sans prose, plain monospace for status lines (12px). */
export const CONSOLE_BODY = "font-wm-console-sans text-[14px] leading-5";
export const CONSOLE_MONO = "font-wm-console-mono text-xs leading-4 tabular-nums";

/** Times in the planner's time zone, so the server render and the browser agree. */
export const shortTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
export const shortDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export const fullDateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: TZ, dateStyle: "medium", timeStyle: "long" });

/** Appends a dictated phrase to a text value. */
export const appendPhrase = (v: string, t: string) => (v.trim() ? `${v.trimEnd()} ${t}` : t);

/** Mic toggle for one text input; renders nothing where the browser has no Web Speech. */
export function MicButton({ onText, field }: { onText: (t: string) => void; field: string }) {
  const d = useDictation(onText);
  if (!d.supported) return null;
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={d.toggle} aria-pressed={d.listening} aria-label={`Dictate into ${field}`}
        title={d.listening ? "Stop dictation (Esc)" : "Dictate"}
        className={`grid size-8 place-items-center rounded-tile border focus-visible:outline-2 focus-visible:outline-wm-blue ${
          d.listening ? "border-wm-red bg-wm-red-dim text-wm-red" : `${FIELD_BORDER} text-wm-muted hover:text-wm-text`}`}>
        {d.listening ? <MicOff aria-hidden className="size-3.5" /> : <Mic aria-hidden className="size-3.5" />}
      </button>
      <span className="max-w-48 truncate text-[13px] text-wm-subtle italic" aria-live="polite">{d.interim}</span>
      {d.error ? <span role="alert" className="text-[13px] text-wm-red">{d.error}</span> : null}
    </span>
  );
}

type FieldProps = {
  label: string;
  value: string;
  /** A state setter, so a dictated phrase appends to the latest value. */
  onChange: React.Dispatch<React.SetStateAction<string>>;
  hideLabel?: boolean;
  rows?: number;
  multiline?: boolean;
  placeholder?: string;
  maxLength?: number;
  required?: boolean;
  name?: string;
  /** Marks the field for assistive tech and draws a red edge. */
  invalid?: boolean;
};

/** Field edges at 3:1 or more against the dark backgrounds (WCAG 1.4.11); --wm-field-border is Work Mode only. */
export const FIELD_BORDER = "border-wm-field-border hover:border-wm-muted";
/** 16px on phones so iOS does not zoom on focus; 14.5px from md up. */
export const INPUT = `w-full rounded-tile border ${FIELD_BORDER} bg-wm-backdrop px-2.5 py-1.5 text-base text-wm-text placeholder:text-wm-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-wm-blue aria-invalid:border-wm-red disabled:cursor-not-allowed disabled:opacity-50 md:text-body`;

/** A labelled text input or textarea with its mic button. */
export function DictationField({ label, value, onChange, hideLabel, rows = 3, multiline = true, placeholder, maxLength, required, name, invalid }: FieldProps) {
  const id = React.useId();
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className={hideLabel ? "sr-only" : LABEL}>{label}</label>
      <div className="flex items-start gap-2">
        {multiline ? (
          <textarea id={id} name={name} rows={rows} value={value} onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder} maxLength={maxLength} required={required} aria-invalid={invalid || undefined} className={`${INPUT} resize-y`} />
        ) : (
          <input id={id} name={name} type="text" autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder}
            maxLength={maxLength} required={required} aria-invalid={invalid || undefined} className={INPUT} />
        )}
        <MicButton field={label} onText={(t) => onChange((v) => appendPhrase(v, t))} />
      </div>
    </div>
  );
}

export const BUTTON =
  "wm-hover inline-flex min-h-8 items-center gap-1.5 rounded-tile border border-wm-border-strong px-3 font-wm-sans text-[13px] font-medium text-wm-text hover:bg-wm-card-2 focus-visible:outline-2 focus-visible:outline-wm-blue disabled:opacity-50";
export const BUTTON_PRIMARY =
  "wm-hover inline-flex min-h-8 items-center gap-1.5 rounded-tile bg-wm-text px-3 font-wm-sans text-[13px] font-semibold text-wm-backdrop hover:bg-wm-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-wm-blue disabled:opacity-50";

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
  if (e === "not_hub_repo") return "That repo is not on the hub repos list. The owner can add it under Hub repos.";
  return e ? `Failed: ${e}` : `Failed (${status}).`;
}

const DRIVES = [
  ["auto", "Auto", "The agents run it end to end; BigBossSteven answers first."],
  ["plan", "Plan", "Shape the plan with the Qualifier in a chat; it merges only when you allow it."],
] as const;

/** The Plan/Auto choice (hub v3.25) on the new-job form and a job's page. */
export function DriveField({ value, onChange, disabled }: { value: "auto" | "plan"; onChange: (v: "auto" | "plan") => void; disabled?: boolean }) {
  return (
    <fieldset className="grid gap-1" disabled={disabled}>
      <legend className={LABEL}>Drive</legend>
      {DRIVES.map(([v, label, hint]) => (
        <label key={v} className={`flex items-baseline gap-2 text-wm-text ${BODY}`}>
          <input type="radio" name="drive" value={v} checked={value === v} onChange={() => onChange(v)} className="accent-wm-lane" />
          <span className="font-semibold">{label}</span>
          <span className="text-[13px] text-wm-muted">{hint}</span>
        </label>
      ))}
    </fieldset>
  );
}
