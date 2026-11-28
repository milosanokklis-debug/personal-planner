import * as React from "react";
import { SearchBox } from "./search";

/** The centre column's top bar: breadcrumb and search, like the reference header. */
export function CentreHeader({ crumb, actions }: { crumb: string; actions?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b border-wm-border bg-wm-panel/95 px-4 backdrop-blur md:px-6">
      <nav aria-label="Breadcrumb" className="min-w-0 shrink truncate text-md">
        <span className="text-wm-subtle">Work mode</span>
        <span aria-hidden="true" className="px-1.5 text-wm-subtle">·</span>
        <span aria-current="page" className="font-medium text-wm-text">{crumb}</span>
      </nav>
      <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
        <SearchBox />
        {actions}
      </div>
    </header>
  );
}

/** Title row: a title, a green status pill and a subtitle. */
export function TitleRow({ title, pill, subtitle, pillTone = "green" }: { title: string; pill: string; subtitle: string; pillTone?: "green" | "amber" }) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2.5">
        <h1 className="text-2xl font-semibold tracking-tight text-wm-text">{title}</h1>
        <StatusPill tone={pillTone}>{pill}</StatusPill>
      </div>
      <p className="text-body text-wm-muted">{subtitle}</p>
    </div>
  );
}

const TONE = {
  green: "border-wm-green/30 bg-wm-green-dim text-wm-green",
  blue: "border-wm-blue/30 bg-wm-blue-dim text-wm-blue",
  amber: "border-wm-amber/30 bg-wm-amber-dim text-wm-amber",
  red: "border-wm-red/30 bg-wm-red-dim text-wm-red",
  grey: "border-wm-border bg-wm-card-2 text-wm-muted",
} as const;
export type Tone = keyof typeof TONE;

export function StatusPill({ tone = "green", children }: { tone?: Tone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-tile border px-1.5 text-2xs font-medium ${TONE[tone]}`}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}

/** A dark square card with a title bar, like the reference's Progress and Attribution panels. */
export function Card({ title, icon, actions, children, className = "", id }: { title: string; icon?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} aria-label={title} className={`flex min-w-0 flex-col rounded-tile border border-wm-border bg-wm-card ${className}`}>
      <div className="flex min-h-12 flex-wrap items-center gap-2 px-4 pt-3">
        {icon}
        <h2 className="text-lg font-medium text-wm-text">{title}</h2>
        {actions ? <div className="ml-auto flex flex-wrap items-center gap-1.5">{actions}</div> : null}
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-4 pt-2">{children}</div>
    </section>
  );
}

/** A grey placeholder block for the skeletons; the caller gives it the final size. */
export function Bone({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded-tile bg-wm-card-2 motion-reduce:animate-none ${className}`} />;
}
