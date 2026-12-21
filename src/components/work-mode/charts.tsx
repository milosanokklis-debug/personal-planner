import * as React from "react";
import { MONO, WORD } from "./dash";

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
 * A 14-day (or, with `per="hour"`, hourly) figure line (dashboard-directions.md §1): a grey body with only today's point lit in the lane colour, a
 * dot of radius `r`. `fromMin` scales from the lowest value (build time) instead of 0. With `fluid` the svg fills its
 * box and its viewBox follows the measured width, so the dot stays round. Its label lists every day, oldest first; an hourly one
 * names the low, the high and now.
 */
export function Sparkline({ label, values, width = 96, height = 16, r = 2, fluid = false, format = String, approx = false, animate = false, fromMin = false, per = "day" }: {
  label: string; values: (number | null)[]; width?: number; height?: number; r?: number; fluid?: boolean; format?: (v: number) => string; approx?: boolean;
  animate?: boolean; fromMin?: boolean; per?: "day" | "hour";
}) {
  const ref = React.useRef<SVGSVGElement>(null);
  const [measured, setMeasured] = React.useState(0);
  React.useEffect(() => {
    const el = ref.current;
    if (!fluid || !el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => setMeasured(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fluid]);
  const W = fluid && measured > 0 ? measured : width;
  const H = height;
  const n = values.length;
  const nums = values.filter((v): v is number => v !== null && Number.isFinite(v));
  const lo = fromMin && nums.length ? Math.min(...nums) : 0;
  const hi = nums.length ? Math.max(...nums) : 0;
  const flat = n < 2 || hi === lo;
  const flatY = nums.every((v) => v === 0) ? H - r : H / 2;
  const y = (v: number) => (flat ? flatY : H - r - ((v - lo) / (hi - lo)) * (H - 2 * r));
  const x = (i: number) => (n < 2 ? W - r : r + (i * (W - 2 * r)) / (n - 1));
  const empty = nums.length === 0;
  const d = empty
    ? `M${r} ${H - r}L${W - r} ${H - r}`
    : n === 1
      ? `M${r} ${r2(flatY)}L${W - r} ${r2(flatY)}`
      : linePath(values.map((v, i) => (v === null || !Number.isFinite(v) ? null : [x(i), y(v)])));
  const today = n ? values[n - 1] : null;
  const f = fmtOr(format);
  const name = !n
    ? `${label}: no data yet`
    : per === "day"
      ? `${label}, ${n} days, oldest first: ${values.map(f).join(", ")}; today ${f(today)}${approx ? " (approx.)" : ""}`
      : `${label}, last ${n} hours: low ${f(nums.length ? Math.min(...nums) : null)}, high ${f(nums.length ? hi : null)}, now ${f(today)}`;
  return (
    <svg ref={ref} role="img" aria-label={name} width={fluid ? "100%" : W} height={H} viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio={fluid ? "none" : undefined} className="block shrink-0 overflow-visible">
      <path d={d} fill="none" stroke={empty ? "var(--wm-dash-line)" : "var(--wm-dash-spark)"} strokeWidth="1.25" strokeLinejoin="round" strokeLinecap="round"
        pathLength={1} className={animate ? "wm-draw" : undefined} />
      <circle data-today r={r} cx={W - r} cy={r2(today === null ? H - r : y(today))} fill={today === null ? "var(--wm-dash-subtle)" : "var(--wm-lane)"}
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

/** An 8 x 2 tick mark for a legend (the per-day tick of a `TrendChart`). */
export function LegendTick({ fill }: { fill: string }) {
  return (
    <svg aria-hidden width="8" height="8" viewBox="0 0 8 8" className="shrink-0">
      <rect y="3" width="8" height="2" fill={fill} />
    </svg>
  );
}

/**
 * One 12 px bar of parts (1 px ground gaps between them) and a legend of mark, word and count per part (`legend`
 * false: the bar alone, for a compact row). Renders nothing when the parts sum to 0, so the caller shows its empty sentence.
 */
export function StackedBar({ label, parts, animate = false, legend = true }: { label: string; parts: BarPart[]; animate?: boolean; legend?: boolean }) {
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
      {legend ? <ul className="mt-2">
        {shown.map((p) => (
          <li key={p.key} className="flex min-h-7 items-center gap-2">
            <LegendSquare fill={TONE_FILL[p.tone]} />
            <span className="min-w-0 truncate text-[13px] leading-[18px] text-wm-dash-muted">{p.label}</span>
            <span className={`ml-auto text-xs leading-4 text-wm-dash-text ${MONO}`}>{p.count}</span>
          </li>
        ))}
      </ul> : null}
    </div>
  );
}

/**
 * Bars per day (optionally a second series stacked on them in red), an optional line and optional ticks (a 2 px mark
 * per day), on one shared 0..max scale. Bars and ticks are HTML in equal day slots, each 60% of its slot and at most
 * 16 px wide (as `DayBars`); the line is a stretched svg over them with a ground-coloured halo under it, and today's
 * line point is an HTML dot so it stays round. `label` is the full accessible name and must state the numbers.
 * "max n" sits above, the first day and "today" below.
 */
export function TrendChart({ label, days, bars, stack, line, ticks, dot = false, height = 96, highlightTodayBar = false, animate = false }: {
  label: string; days: string[]; bars?: number[]; stack?: number[]; line?: number[]; ticks?: number[]; dot?: boolean; height?: number;
  highlightTodayBar?: boolean; animate?: boolean;
}) {
  const H = height - 1;
  const n = days.length;
  const W = Math.max(1, n) * 10;
  const last = n - 1;
  const max = Math.max(0, ...days.map((_, i) => (bars?.[i] ?? 0) + (stack?.[i] ?? 0)), ...(line ?? []), ...(ticks ?? []));
  const scale = max > 0 ? (H - 1) / max : 0;
  const y = (v: number) => H - v * scale;
  const lineD = line && n ? (n === 1 ? `M0 ${r2(y(line[0]))}L10 ${r2(y(line[0]))}` : linePath(line.map((v, i) => [i * 10 + 5, y(v)]))) : null;
  const dotAt = dot && line && n ? { left: ((last * 10 + 5) / W) * 100, top: (y(line[last]) / H) * 100 } : null;
  const small = `text-xs leading-4 text-wm-dash-subtle ${MONO}`;
  const stroke = { fill: "none", strokeLinejoin: "round", strokeLinecap: "round", vectorEffect: "non-scaling-stroke", pathLength: 1 } as const;
  const bar = "block w-full";
  return (
    <div className="grid gap-1">
      <span className={small}>max {max}</span>
      <div role="img" aria-label={label} className="relative flex border-b border-wm-dash-line" style={{ height }}>
        {days.map((day, i) => {
          const bh = r2((bars?.[i] ?? 0) * scale);
          const sh = r2((stack?.[i] ?? 0) * scale);
          const t = ticks?.[i] ?? 0;
          return (
            <span key={day} className="relative flex h-full min-w-0 flex-1 items-end justify-center">
              {bh > 0 || sh > 0 ? (
                <span className={`flex w-3/5 max-w-4 flex-col ${animate ? "wm-grow" : ""}`}>
                  {sh > 0 ? <span className={`${bar} bg-wm-red`} style={{ height: sh }} /> : null}
                  {bh > 0 ? <span className={`${bar} ${highlightTodayBar && i === last ? "bg-wm-lane" : "bg-wm-dash-spark"}`} style={{ height: bh }} /> : null}
                </span>
              ) : null}
              {t > 0 ? (
                <span className="absolute left-1/2 h-0.5 w-3/5 max-w-4 -translate-x-1/2 bg-wm-dash-muted" style={{ bottom: r2(t * scale - 1) }} />
              ) : null}
            </span>
          );
        })}
        {lineD ? (
          <svg aria-hidden width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-0 block overflow-visible">
            <path d={lineD} stroke="var(--wm-dash-raised)" strokeWidth="3.25" {...stroke} className={animate ? "wm-draw" : undefined} />
            <path d={lineD} stroke="var(--wm-dash-muted)" strokeWidth="1.25" {...stroke} className={animate ? "wm-draw" : undefined} />
          </svg>
        ) : null}
        {dotAt ? (
          <span data-today aria-hidden className={`absolute size-1 rounded-full bg-wm-lane ${animate ? "wm-dot-in" : ""}`}
            style={{ left: `calc(${r2(dotAt.left)}% - 2px)`, top: `calc(${r2(dotAt.top)}% - 2px)` }} />
        ) : null}
      </div>
      {n ? (
        <span className={`flex justify-between ${small}`}>
          <span>{dayLabel(days[0])}</span>
          <span>today</span>
        </span>
      ) : null}
    </div>
  );
}

/**
 * One bar per day in HTML, so a bar keeps its pixel width at any plate width: at least `minSlots` equal slots (empty
 * ones on the left, today last), each bar 60% of its slot and at most 16 px wide. Past days are grey and today's bar
 * is in the lane colour. "max" sits above, the first day and "today" below, under their own slots.
 */
export function DayBars({ label, days, values, minSlots = 14, height = 64, format = String, animate = false }: {
  label: string; days: string[]; values: number[]; minSlots?: number; height?: number; format?: (v: number) => string; animate?: boolean;
}) {
  const n = days.length;
  const slots = Math.max(minSlots, n);
  const pad = slots - n;
  const max = Math.max(0, ...values);
  const small = `text-xs leading-4 text-wm-dash-subtle ${MONO}`;
  const firstAt = ((pad + 0.5) / slots) * 100;
  return (
    <div className="grid gap-1">
      <span className={small}>max {format(max)}</span>
      <div role="img" aria-label={label} className="flex items-end border-b border-wm-dash-line" style={{ height }}>
        {Array.from({ length: slots }, (_, i) => {
          const d = i - pad;
          const v = d >= 0 ? values[d] ?? 0 : 0;
          const h = max > 0 ? (v / max) * (height - 1) : 0;
          return (
            <span key={i} className="flex h-full min-w-0 flex-1 items-end justify-center">
              {h > 0 ? (
                <span className={`block w-3/5 max-w-4 ${d === n - 1 ? "bg-wm-lane" : "bg-wm-dash-spark"} ${animate ? "wm-grow" : ""}`}
                  style={{ height: Math.max(1, r2(h)) }} />
              ) : null}
            </span>
          );
        })}
      </div>
      {n ? (
        <span className={`relative h-4 ${small}`}>
          {n > 1 ? (
            <span className="absolute top-0 -translate-x-1/2 whitespace-nowrap" style={{ left: `clamp(1.5rem, ${r2(firstAt)}%, calc(100% - 5rem))` }}>
              {dayLabel(days[0])}
            </span>
          ) : null}
          <span className="absolute top-0 right-0">today</span>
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
