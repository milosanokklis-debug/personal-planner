import * as React from "react";
import { DMONO as MONO, WORD } from "./dash";

export type Tone = "green" | "amber" | "red" | "blue" | "lane" | "plain";
export type BarPart = { key: string; label: string; count: number; tone: Tone };

export const TONE_FILL: Record<Tone, string> = {
  green: "var(--wm-green)",
  amber: "var(--wm-amber)",
  red: "var(--wm-red)",
  blue: "var(--wm-blue)",
  lane: "var(--wm-lane)",
  plain: "var(--wm-dash-subtle)",
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const fmtOr = (format: (v: number) => string) => (v: number | null) => (v === null ? "–" : format(v));
/** "2026-11-16" -> "Nov 16" (a local day key, formatted as UTC). */
export const dayLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** Points to one path; a null value lifts the pen, an isolated point draws as a round dot. */
function linePath(points: ([number, number] | null)[]): string {
  const segs: [number, number][][] = [];
  let cur: [number, number][] | null = null;
  for (const p of points) {
    if (!p) {
      cur = null;
      continue;
    }
    if (!cur) segs.push((cur = []));
    cur.push(p);
  }
  return segs
    .map((s) => (s.length === 1 ? `M${r2(s[0][0])} ${r2(s[0][1])}h0` : s.map(([x, y], i) => `${i ? "L" : "M"}${r2(x)} ${r2(y)}`).join("")))
    .join("");
}

/**
 * A 14-day figure line (dashboard-directions.md §1): a grey body with only today's point lit in the lane colour.
 * `fromMin` scales from the lowest value (build time) instead of 0. Its label lists every value, oldest first.
 */
export function Sparkline({ label, values, width = 96, height = 16, format = String, approx = false, animate = false, fromMin = false }: {
  label: string; values: (number | null)[]; width?: number; height?: number; format?: (v: number) => string; approx?: boolean; animate?: boolean; fromMin?: boolean;
}) {
  const W = width;
  const H = height;
  const n = values.length;
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = fromMin && nums.length ? Math.min(...nums) : 0;
  const hi = nums.length ? Math.max(...nums) : 0;
  const flat = n < 2 || hi === lo;
  const flatY = nums.every((v) => v === 0) ? H - 2 : H / 2;
  const y = (v: number) => (flat ? flatY : H - 2 - ((v - lo) / (hi - lo)) * (H - 4));
  const x = (i: number) => (n < 2 ? W - 2 : 2 + (i * (W - 4)) / (n - 1));
  const empty = nums.length === 0;
  const d = empty
    ? `M2 ${H - 2}L${W - 2} ${H - 2}`
    : n === 1
      ? `M2 ${r2(flatY)}L${W - 2} ${r2(flatY)}`
      : linePath(values.map((v, i) => (v === null || !Number.isFinite(v) ? null : [x(i), y(v)])));
  const today = n ? values[n - 1] : null;
  const f = fmtOr(format);
  const name = n
    ? `${label}, ${n} days, oldest first: ${values.map(f).join(", ")}; today ${f(today)}${approx ? " (approx.)" : ""}`
    : `${label}: no data yet`;
  return (
    <svg role="img" aria-label={name} width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="block shrink-0 overflow-visible">
      <path d={d} fill="none" stroke={empty ? "var(--wm-dash-line)" : "var(--wm-dash-spark)"} strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round"
        pathLength={1} className={animate ? "wm-draw" : undefined} />
      <circle data-today r="2" cx={W - 2} cy={r2(today === null ? H - 2 : y(today))} fill={today === null ? "var(--wm-dash-subtle)" : "var(--wm-lane)"}
        className={animate ? "wm-dot-in" : undefined} />
    </svg>
  );
}

/** An 8 x 8 tone square for a legend; hidden from assistive tech, since its word sits next to it. */
export function LegendSquare({ fill }: { fill: string }) {
  return (
    <svg aria-hidden width="8" height="8" viewBox="0 0 8 8" className="shrink-0">
      <rect width="8" height="8" rx="1" fill={fill} />
    </svg>
  );
}

/** A 12 x 1.25 line mark for a legend. */
export function LegendLine({ stroke }: { stroke: string }) {
  return (
    <svg aria-hidden width="12" height="8" viewBox="0 0 12 8" className="shrink-0">
      <path d="M0 4H12" stroke={stroke} strokeWidth="1.25" />
    </svg>
  );
}

/**
 * One 12 px bar of parts (1 px ground gaps between them) and a legend of mark, word and count per part. Renders
 * nothing when the parts sum to 0, so the caller shows its empty sentence.
 */
export function StackedBar({ label, parts, animate = false }: { label: string; parts: BarPart[]; animate?: boolean }) {
  const shown = parts.filter((p) => p.count > 0);
  const total = shown.reduce((s, p) => s + p.count, 0);
  if (total === 0) return null;
  const starts = shown.map((_, i) => shown.slice(0, i).reduce((s, p) => s + p.count, 0));
  return (
    <div>
      <svg role="img" aria-label={`${label}: ${shown.map((p) => `${p.label} ${p.count}`).join(", ")}; total ${total}`} width="100%" height="12"
        viewBox={`0 0 ${total} 12`} preserveAspectRatio="none" style={{ borderRadius: 2 }} className="block">
        {shown.map((p, i) => {
          return (
            <rect key={p.key} x={starts[i]} y="0" width={p.count} height="12" fill={TONE_FILL[p.tone]} stroke="var(--wm-dash-raised)" strokeWidth="1"
              vectorEffect="non-scaling-stroke" className={animate ? "wm-grow-x" : undefined} />
          );
        })}
      </svg>
      <ul className="mt-2">
        {shown.map((p) => (
          <li key={p.key} className="flex min-h-7 items-center gap-2">
            <LegendSquare fill={TONE_FILL[p.tone]} />
            <span className="min-w-0 truncate text-[13px] leading-[18px] text-wm-dash-muted">{p.label}</span>
            <span className={`ml-auto text-xs leading-4 text-wm-dash-text ${MONO}`}>{p.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Bars per day (optionally a second series stacked on them in red) and an optional line, on one shared 0..max scale.
 * The svg stretches to its box; today's line point is an HTML dot over it so it stays round. `label` is the full
 * accessible name and must state the numbers. With `axis`, "max n" sits above and the first day and "today" below.
 */
export function TrendChart({ label, days, bars, stack, line, dot = false, height = 96, highlightTodayBar = false, animate = false, axis = true }: {
  label: string; days: string[]; bars?: number[]; stack?: number[]; line?: number[]; dot?: boolean; height?: number;
  highlightTodayBar?: boolean; animate?: boolean; axis?: boolean;
}) {
  const H = height;
  const n = days.length;
  const W = Math.max(1, n) * 10;
  const last = n - 1;
  const max = Math.max(0, ...days.map((_, i) => (bars?.[i] ?? 0) + (stack?.[i] ?? 0)), ...(line ?? []));
  const scale = max > 0 ? (H - 2) / max : 0;
  const y = (v: number) => H - 1 - v * scale;
  const lineD = line && n ? (n === 1 ? `M0 ${r2(y(line[0]))}L10 ${r2(y(line[0]))}` : linePath(line.map((v, i) => [i * 10 + 5, y(v)]))) : null;
  const dotAt = dot && line && n ? { left: ((last * 10 + 5) / W) * 100, top: (y(line[last]) / H) * 100 } : null;
  const small = `text-xs leading-4 text-wm-dash-subtle ${MONO}`;
  return (
    <div className="grid gap-1">
      {axis ? <span className={small}>max {max}</span> : null}
      <div className="relative">
        <svg role="img" aria-label={label} width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block">
          {days.map((day, i) => {
            const b = bars?.[i] ?? 0;
            const s = stack?.[i] ?? 0;
            const bh = b * scale;
            const sh = s * scale;
            return (
              <g key={day} className={animate ? "wm-grow" : undefined}>
                {bh > 0 ? (
                  <rect x={i * 10 + 2} y={r2(H - 1 - bh)} width="6" height={r2(bh)}
                    fill={highlightTodayBar && i === last ? "var(--wm-lane)" : "var(--wm-dash-spark)"} />
                ) : null}
                {sh > 0 ? <rect x={i * 10 + 2} y={r2(H - 1 - bh - sh)} width="6" height={r2(sh)} fill="var(--wm-red)" /> : null}
              </g>
            );
          })}
          <path d={`M0 ${H - 0.5}H${W}`} stroke="var(--wm-dash-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
          {lineD ? (
            <path d={lineD} fill="none" stroke="var(--wm-dash-muted)" strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round"
              vectorEffect="non-scaling-stroke" pathLength={1} className={animate ? "wm-draw" : undefined} />
          ) : null}
        </svg>
        {dotAt ? (
          <span data-today aria-hidden className={`absolute size-1 rounded-full bg-wm-lane ${animate ? "wm-dot-in" : ""}`}
            style={{ left: `calc(${r2(dotAt.left)}% - 2px)`, top: `calc(${r2(dotAt.top)}% - 2px)` }} />
        ) : null}
      </div>
      {axis && n ? (
        <span className={`flex justify-between ${small}`}>
          <span>{dayLabel(days[0])}</span>
          <span>today</span>
        </span>
      ) : null}
    </div>
  );
}

/** A 10 px slot square: filled in the lane colour when busy, a hairline outline when idle. */
function Square({ x, busy }: { x: number; busy: boolean }) {
  return busy ? <rect x={x} y="0" width="10" height="10" rx="1" fill="var(--wm-lane)" />
    : <rect x={x + 0.5} y="0.5" width="9" height="9" rx="1" fill="none" stroke="var(--wm-dash-spark)" strokeWidth="1" />;
}

/** One square per PC, 4 px apart, in row order. `label` states the counts and each PC's word. */
export function SlotRow({ label, slots }: { label: string; slots: { name: string; busy: boolean }[] }) {
  const w = Math.max(10, slots.length * 14 - 4);
  return (
    <svg role="img" aria-label={label} width={w} height="10" viewBox={`0 0 ${w} 10`} className="block">
      {slots.map((s, i) => <Square key={s.name} x={i * 14} busy={s.busy} />)}
    </svg>
  );
}

/** A single decorative slot square for a PC row. */
export function SlotSquare({ busy }: { busy: boolean }) {
  return (
    <svg aria-hidden width="10" height="10" viewBox="0 0 10 10" className="shrink-0">
      <Square x={0} busy={busy} />
    </svg>
  );
}

/** One legend item: an aria-hidden mark, the word and the count. Use inside a `ul`. */
export function Legend({ mark, word, n }: { mark?: React.ReactNode; word: string; n: number }) {
  return (
    <li className="flex min-h-7 items-center gap-1.5">
      {mark}
      <span className={WORD}>{word}</span>
      <span className={`text-xs leading-4 text-wm-dash-text ${MONO}`}>{n}</span>
    </li>
  );
}
