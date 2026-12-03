import * as React from "react";
import type { OpsStats } from "@/lib/ops/work-mode-stats";
import { formatDuration } from "@/lib/ops/work-mode-stats";

/** Value text tones on the dark tile; each meets AA on --wm-card (tests/work-mode/contrast.test.ts). */
const TONE = {
  plain: "text-wm-text",
  green: "text-wm-green",
  amber: "text-wm-amber",
  red: "text-wm-red",
  blue: "text-wm-blue",
} as const;
export type TileTone = keyof typeof TONE;

const dash = (v: number | null) => (v === null ? "–" : v.toLocaleString("en-US"));
const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);
export const stateLabel = (s: string) => s.replace(/_/g, " ");
/** "2026-11-27" -> "Nov 27" (the key is already a local day, so format it as UTC). */
const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** Classes per look: "ops" (Jobs and devices) and "wm" (the Work Mode dashboard ledger: Archivo label, Martian figure). */
const VARIANT: Record<"ops" | "wm", { tile: string; box: string; label: string; value: string; hint: string; plain?: string }> = {
  ops: { tile: "min-h-[92px]", box: "bg-wm-card px-4 py-3", label: "font-mono text-xs uppercase tracking-[0.14em] text-wm-muted", value: "text-2xl font-semibold", hint: "text-xs text-wm-muted" },
  wm: {
    tile: "min-h-[100px]",
    box: "bg-wm-dash-raised px-3 py-2.5",
    label: "text-[13px] leading-[18px] font-normal text-wm-dash-muted",
    value: "font-wm-mono font-stretch-[87.5%] text-[20px] leading-6 font-medium",
    hint: "text-xs leading-4 text-wm-dash-subtle line-clamp-2 min-h-8",
    plain: "text-wm-dash-text",
  },
};

/**
 * One square tile: a label, a big tabular value, an optional chart under the value and an optional hint (with an
 * optional `hintTitle`). A `dt`/`dd` group, so use it inside a `dl`.
 */
export function StatTile({ label, value, hint, hintTitle, chart, mark, tone = "plain", className = "", variant = "ops" }: {
  label: string; value: React.ReactNode; hint?: string; hintTitle?: string; chart?: React.ReactNode; mark?: React.ReactNode; tone?: TileTone; className?: string;
  variant?: keyof typeof VARIANT;
}) {
  const v = VARIANT[variant];
  const toneCls = tone === "plain" && v.plain ? v.plain : TONE[tone];
  return (
    <div className={`flex ${v.tile} min-w-0 flex-col justify-between gap-1 ${v.box} ${className}`}>
      <dt className={mark ? `flex items-center gap-1.5 ${v.label}` : v.label}>{mark}{label}</dt>
      <dd className={`${v.value} tabular-nums ${toneCls}`}>{value}</dd>
      {chart ? <dd className="leading-none">{chart}</dd> : null}
      {hint ? <dd className={v.hint} title={hintTitle}>{hint}</dd> : null}
    </div>
  );
}

/** The "Job statistics" strip: a grid of square tiles with 1px rules between them. "–" where a number is unknown. */
export function StatStrip({ stats }: { stats: OpsStats }) {
  const { byState, buildTime, passRate, devops, helpmee, last7 } = stats;
  return (
    <section aria-label="Job statistics" className="rounded-tile border border-wm-border-strong bg-wm-border-strong">
      <dl className="grid grid-cols-2 gap-px sm:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="Jobs per state"
          className="col-span-2 sm:col-span-3 xl:col-span-6"
          value={byState.length ? (
            <ul className="flex flex-wrap gap-1.5 text-sm font-normal">
              {byState.map((s) => (
                <li key={s.key} className="inline-flex items-baseline gap-1.5 rounded-tile border border-wm-border-strong bg-wm-card-2 px-2 py-0.5">
                  <span className="text-wm-muted">{stateLabel(s.key)}</span>
                  <span className="font-semibold text-wm-text">{s.count}</span>
                </li>
              ))}
            </ul>
          ) : "–"}
        />
        <StatTile
          label="Build time"
          value={formatDuration(buildTime.medianMs)}
          hint={`median, build start to PR (approx.)${buildTime.n ? ` · ${buildTime.n} jobs` : ""}`}
        />
        <StatTile
          label="PR pass rate"
          value={pct(passRate.rate)}
          hint={passRate.total ? `${passRate.passed} of ${passRate.total} closed PRs done (from job state)` : "no closed PRs yet"}
          tone={passRate.rate === null ? "plain" : passRate.rate >= 0.8 ? "green" : passRate.rate >= 0.5 ? "amber" : "red"}
        />
        <StatTile label="Devops" value={dash(devops)} hint="jobs with an active devops flag" tone={devops ? "amber" : "plain"} />
        <StatTile label="HELPMEE" value={dash(helpmee)} hint="jobs waiting for you" tone={helpmee ? "red" : "plain"} />
        <StatTile
          label="Last 7 days"
          className="col-span-2"
          value={<span className="text-lg">{last7.done} done · {last7.failed} failed · {last7.prs} PRs</span>}
          hint={`PR build median ${formatDuration(last7.buildTime.medianMs)} (approx.)`}
        />
      </dl>
    </section>
  );
}

/** Seven square day tiles: done, failed and PRs opened per day (New York days, oldest first). */
export function Last7Days({ series }: { series: OpsStats["last7"]["series"] }) {
  return (
    <ol aria-label="Per day, last 7 days" className="grid grid-cols-7 gap-px rounded-tile border border-wm-border-strong bg-wm-border-strong">
      {series.map((d) => (
        <li key={d.day} className="flex min-w-0 flex-col gap-1 bg-wm-card p-1.5 text-xs tabular-nums sm:p-2">
          <span className="font-mono text-xs uppercase text-wm-muted">{dayLabel(d.day)}</span>
          <span className="text-wm-green"><span aria-hidden="true">✓ </span><span className="sr-only">done </span>{d.done}</span>
          <span className="text-wm-red"><span aria-hidden="true">✕ </span><span className="sr-only">failed </span>{d.failed}</span>
          <span className="text-wm-blue"><span aria-hidden="true">PR </span><span className="sr-only">PRs </span>{d.prs}</span>
        </li>
      ))}
    </ol>
  );
}
