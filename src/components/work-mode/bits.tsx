"use client";

import * as React from "react";
import type { JobState } from "@/lib/ops/job-state";
import { TZ, type ProjectStatus } from "@/lib/ops/work-mode-stats";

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
/** A link in running text, without the punctuation that ends the sentence. */
const URL_RE = /(https?:\/\/[^\s<>"']*[^\s<>"'.,;:!?])/;

/** Text with its http(s) links clickable; the rest stays text. */
export function LinkedText({ text }: { text: string }) {
  return text.split(URL_RE).map((part, i) => i % 2 ? (
    <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-wm-blue underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-wm-blue">
      {part}<span className="sr-only"> (opens in a new tab)</span>
    </a>
  ) : part);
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

/** Field edges at 3:1 or more against the dark backgrounds (WCAG 1.4.11); --wm-field-border is Work Mode only. */
export const FIELD_BORDER = "border-wm-field-border hover:border-wm-muted";
/** 16px on phones so iOS does not zoom on focus; 14.5px from md up. */
export const INPUT = `w-full rounded-tile border ${FIELD_BORDER} bg-wm-backdrop px-2.5 py-1.5 text-base text-wm-text placeholder:text-wm-subtle focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-wm-blue aria-invalid:border-wm-red disabled:cursor-not-allowed disabled:opacity-50 md:text-body`;

export type Answer<T> = { ok: true; value: T } | { ok: false; error: string; /** Absent when no answer came. */ status?: number; /** The route's own error. */ code?: string; /** Why the hub refused an owner's write, in its own words. */ detail?: string };

/** POST (or `method`) JSON to a same-origin route; the parsed body, or an error message. */
export const postJson = <T,>(url: string, body: unknown = {}, method = "POST") =>
  send<T>(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Resolves after `ms`, later while the tab is hidden, so a hidden tab reads nothing. */
export const visibleDelay = (ms: number) => new Promise<void>((resolve) => {
  const tick = () => (document.hidden ? setTimeout(tick, ms) : resolve());
  setTimeout(tick, ms);
});

/** GET JSON from a same-origin route; an unreadable answer is an error too. */
export const getJson = <T,>(url: string, signal?: AbortSignal) => send<T>(url, { cache: "no-store", signal });

const NO_ANSWER = "The planner did not answer.";

async function send<T>(url: string, init: RequestInit): Promise<Answer<T>> {
  try {
    const res = await fetch(url, init);
    const b = (await res.json().catch(() => (init.method ? {} : undefined))) as (T & { error?: string; detail?: string }) | undefined;
    if (!b) return { ok: false, error: NO_ANSWER, status: res.status };
    return res.ok ? { ok: true, value: b } : { ok: false, error: hubError(b.error, res.status), status: res.status, code: b.error, detail: b.detail };
  } catch {
    return { ok: false, error: NO_ANSWER };
  }
}

export function hubError(e: string | undefined, status: number): string {
  if (e === "hub_not_configured") return "The hub is not configured.";
  if (e === "hub_unavailable") return "The hub is unavailable.";
  if (e === "hub_unauthorized") return "The hub refused the planner.";
  if (e === "not_hub_repo") return "That repo is not on the hub repos list. The owner can add it under Hub repos.";
  if (e === "not_owner") return "The hub could not verify you as the owner, so the Concierge took nothing. Sign in again; if it stays, the hub's OWNER_* settings are missing.";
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
          {/* raw: a native radio; WmInput is for text entry */}
          <input type="radio" name="drive" value={v} checked={value === v} onChange={() => onChange(v)} className="accent-wm-lane" />
          <span className="font-semibold">{label}</span>
          <span className="text-[13px] text-wm-muted">{hint}</span>
        </label>
      ))}
    </fieldset>
  );
}
