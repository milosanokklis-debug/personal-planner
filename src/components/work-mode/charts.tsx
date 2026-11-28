import * as React from "react";
import { CHART_COLORS } from "./chart-colors";

/**
 * Work mode charts: hand-written SVG, no chart library. Each is memoized, has a fixed height (no layout shift), is
 * one role="img" with a text summary for screen readers, and shows an empty state instead of an empty frame.
 * Colours come from the --wm-* tokens.
 */

const C = CHART_COLORS;

/** "2026-11-27" -> "Nov 27" (the key is already a local day, so format it as UTC). */
export const shortDay = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export function EmptyChart({ height, text }: { height: number; text: string }) {
  return (
    <div style={{ height }} className="grid place-items-center rounded-tile border border-dashed border-wm-border text-center text-sm text-wm-subtle">
      <p className="max-w-64 px-4">{text}</p>
    </div>
  );
}

/**
 * The rendered width of a chart box, so SVGs draw at their real size (round dots, unstretched text). Before the
 * first measure (server render) it uses `fallback`; the box height is fixed, so nothing moves when it changes.
 */
function useWidth(fallback: number): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = React.useRef<HTMLDivElement>(null);
  const [w, setW] = React.useState(fallback);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([e]) => {
      const next = Math.round(e.contentRect.width);
      if (next > 0) setW(next);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

// ---- dot matrix (the reference's "Progress" chart) ----

export type DotSeries = { key: string; label: string; color: string };
export type DotColumn = { day: string; values: (number | null)[] };

function DotMatrixImpl({ columns, series, hidden = [], rows = 12, height = 200, label, empty }: {
  columns: DotColumn[]; series: DotSeries[]; hidden?: string[]; rows?: number; height?: number; label: string; empty: string;
}) {
  const [ref, w] = useWidth(720);
  const shown = series.map((s, i) => ({ ...s, i })).filter((s) => !hidden.includes(s.key));
  const totals = columns.map((c) => (c.values.every((v) => v === null) ? null : shown.reduce((t, s) => t + (c.values[s.i] ?? 0), 0)));
  const max = Math.max(0, ...totals.map((t) => t ?? 0));
  if (!columns.length || max === 0) return <EmptyChart height={height} text={empty} />;
  const axisW = 30;
  const axisH = 18;
  const cw = (w - axisW) / columns.length;
  const ch = (height - axisH) / rows;
  const r = Math.max(1, Math.min(cw, ch) * 0.34);
  const every = Math.max(1, Math.ceil(columns.length / Math.max(2, Math.floor(w / 110))));
  const sum = totals.reduce<number>((t, v) => t + (v ?? 0), 0);
  const peak = columns[totals.indexOf(max)];
  return (
    <div ref={ref} className="w-full" style={{ height }}>
    <svg role="img" aria-label={`${label}: ${sum} in ${columns.length} days, peak ${max} on ${shortDay(peak.day)}`} viewBox={`0 0 ${w} ${height}`} className="block w-full" style={{ height }}>
      {[max, Math.round(max / 2), 0].map((v, i) => (
        <text key={i} x={0} y={i === 0 ? 10 : i === 1 ? (height - axisH) / 2 + 4 : height - axisH} fontSize="10" fill={C.muted}>{v}</text>
      ))}
      {columns.map((c, ci) => {
        const x = axisW + ci * cw + cw / 2;
        const unknown = totals[ci] === null;
        // filled dots per series, bottom up
        const fills: string[] = [];
        if (!unknown) for (const s of shown) for (let k = 0; k < Math.round(((c.values[s.i] ?? 0) / max) * rows); k++) fills.push(s.color);
        return (
          <g key={c.day}>
            {Array.from({ length: rows }, (_, ri) => {
              const y = height - axisH - ri * ch - ch / 2;
              return <rect key={ri} x={x - r} y={y - r} width={r * 2} height={r * 2} rx={r * 0.35} fill={fills[ri] ?? C.off} opacity={unknown ? 0.35 : 1} />;
            })}
            {ci % every === 0 ? <text x={x} y={height - 4} fontSize="10" fill={C.muted} textAnchor="middle">{shortDay(c.day)}</text> : null}
          </g>
        );
      })}
    </svg>
    </div>
  );
}
export const DotMatrix = React.memo(DotMatrixImpl);

// ---- two-line area chart (PRs opened vs closed) ----

export type LinePoint = { day: string; a: number; b: number };

function LineAreaImpl({ points, labels, height = 180, label, empty }: { points: LinePoint[]; labels: [string, string]; height?: number; label: string; empty: string }) {
  const [ref, w] = useWidth(600);
  const max = Math.max(0, ...points.map((p) => Math.max(p.a, p.b)));
  if (!points.length || max === 0) return <EmptyChart height={height} text={empty} />;
  const pad = 16;
  const x = (i: number) => pad + (i * (w - pad * 2)) / Math.max(1, points.length - 1);
  const y = (v: number) => height - 20 - (v / max) * (height - 34);
  const path = (k: "a" | "b") => points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(" ");
  const area = `${path("a")} L${x(points.length - 1)},${height - 20} L${x(0)},${height - 20} Z`;
  const sum = (k: "a" | "b") => points.reduce((t, p) => t + p[k], 0);
  return (
    <div ref={ref} className="w-full" style={{ height }}>
    <svg role="img" aria-label={`${label}: ${sum("a")} ${labels[0].toLowerCase()}, ${sum("b")} ${labels[1].toLowerCase()} in ${points.length} days`} viewBox={`0 0 ${w} ${height}`} className="block w-full" style={{ height }}>
      <defs>
        <linearGradient id="wm-area" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={C.blue} stopOpacity="0.35" />
          <stop offset="1" stopColor={C.blue} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((f) => <line key={f} x1={pad} x2={w - pad} y1={y(max * f)} y2={y(max * f)} stroke={C.grid} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />)}
      <path d={area} fill="url(#wm-area)" />
      <path d={path("a")} fill="none" stroke={C.blue} strokeWidth="2" vectorEffect="non-scaling-stroke" />
      <path d={path("b")} fill="none" stroke={C.green} strokeWidth="2" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      <text x={pad} y={height - 4} fontSize="10" fill={C.muted}>{shortDay(points[0].day)}</text>
      <text x={w - pad} y={height - 4} fontSize="10" fill={C.muted} textAnchor="end">{shortDay(points.at(-1)!.day)}</text>
    </svg>
    </div>
  );
}
export const LineArea = React.memo(LineAreaImpl);

// ---- donut ----

export type Slice = { label: string; value: number; color: string };

function DonutImpl({ slices, center, sub, size = 150, label, empty }: { slices: Slice[]; center: string; sub: string; size?: number; label: string; empty: string }) {
  const total = slices.reduce((t, s) => t + s.value, 0);
  if (total === 0) return <EmptyChart height={size} text={empty} />;
  const r = 15.9155; // circumference 100
  // Each arc starts where the previous ended (dash offset 25 = 12 o'clock).
  const arcs = slices.filter((s) => s.value > 0).map((s) => ({ ...s, pct: (s.value / total) * 100 }));
  const offsets = arcs.map((_, i) => 25 - arcs.slice(0, i).reduce((t, a) => t + a.pct, 0));
  return (
    <div className="flex items-center gap-5" style={{ height: size }}>
      <svg role="img" aria-label={`${label}: ${slices.map((s) => `${s.label} ${s.value}`).join(", ")}`} viewBox="0 0 42 42" style={{ width: size, height: size }} className="shrink-0">
        <circle cx="21" cy="21" r={r} fill="none" stroke={C.off} strokeWidth="5" />
        {arcs.map((s, i) => (
          <circle key={s.label} cx="21" cy="21" r={r} fill="none" stroke={s.color} strokeWidth="5" strokeDasharray={`${s.pct} ${100 - s.pct}`} strokeDashoffset={offsets[i]} />
        ))}
        <text x="21" y="21" textAnchor="middle" fontSize="7" fontWeight="600" fill="var(--wm-text)">{center}</text>
        <text x="21" y="27" textAnchor="middle" fontSize="3" fill={C.muted}>{sub}</text>
      </svg>
      <ul className="flex flex-col gap-1.5 text-sm" aria-hidden="true">
        {slices.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-wm-muted">
            <span className="size-2.5 rounded-tile" style={{ background: s.color }} />
            {s.label}
            <span className="ml-auto pl-3 font-medium tabular-nums text-wm-text">{s.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
export const Donut = React.memo(DonutImpl);

// ---- horizontal bars ----

export type Bar = { label: string; value: number; color?: string };

function BarListImpl({ bars, label, empty, rowHeight = 28 }: { bars: Bar[]; label: string; empty: string; rowHeight?: number }) {
  const max = Math.max(0, ...bars.map((b) => b.value));
  const height = bars.length * rowHeight;
  if (max === 0) return <EmptyChart height={Math.max(height, 112)} text={empty} />;
  return (
    <div role="img" aria-label={`${label}: ${bars.map((b) => `${b.label} ${b.value}`).join(", ")}`} className="flex flex-col justify-center" style={{ height }}>
      {bars.map((b) => (
        <div key={b.label} aria-hidden="true" className="flex items-center gap-3 text-xs" style={{ height: rowHeight }}>
          <span className="w-24 shrink-0 truncate text-wm-muted">{b.label}</span>
          <span className="h-3.5 min-w-0 flex-1 overflow-hidden rounded-[3px] bg-wm-dot-off">
            <span className="block h-full rounded-[3px]" style={{ width: `${(b.value / max) * 100}%`, background: b.color ?? C.blue }} />
          </span>
          <span className="w-8 shrink-0 text-right tabular-nums text-wm-text">{b.value}</span>
        </div>
      ))}
    </div>
  );
}
export const BarList = React.memo(BarListImpl);

// ---- heatmap (weeks x weekdays, dot cells) ----

function HeatmapImpl({ days, label, empty, height = 132 }: { days: { day: string; total: number | null }[]; label: string; empty: string; height?: number }) {
  const max = Math.max(0, ...days.map((d) => d.total ?? 0));
  if (!days.length || max === 0) return <EmptyChart height={height} text={empty} />;
  // Column per week, Monday at the top; the first column is padded so weekdays line up.
  const firstDow = (new Date(`${days[0].day}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weeks = Math.ceil((days.length + firstDow) / 7);
  const cell = 14;
  const w = weeks * cell + 24;
  const level = (v: number) => (v === 0 ? 0 : Math.min(4, Math.ceil((v / max) * 4)));
  const ops = [1, 0.3, 0.5, 0.75, 1];
  const active = days.filter((d) => (d.total ?? 0) > 0).length;
  return (
    <svg role="img" aria-label={`${label}: active on ${active} of ${days.length} days, busiest day ${max} events`} viewBox={`0 0 ${w} ${7 * cell}`} className="w-full" style={{ height }}>
      {["M", "", "W", "", "F", "", ""].map((t, i) => <text key={i} x={0} y={i * cell + 10} fontSize="9" fill={C.muted}>{t}</text>)}
      {days.map((d, i) => {
        const k = i + firstDow;
        const x = 24 + Math.floor(k / 7) * cell;
        const y = (k % 7) * cell;
        const lv = d.total === null ? -1 : level(d.total);
        return (
          <rect key={d.day} x={x + 2} y={y + 2} width={cell - 4} height={cell - 4} rx={2.5}
            fill={lv <= 0 ? C.off : C.blue} opacity={lv === -1 ? 0.3 : ops[Math.max(lv, 0)]}>
            <title>{`${shortDay(d.day)}: ${d.total === null ? "unknown" : `${d.total} events`}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}
export const Heatmap = React.memo(HeatmapImpl);

// ---- quota bands ----

export type BandLane = { label: string; segments: { from: string; to: string; state: "ok" | "near_limit" }[] };

function UsageBandsImpl({ lanes, from, to, label, empty, height = 96 }: { lanes: BandLane[]; from: string; to: string; label: string; empty: string; height?: number }) {
  if (!lanes.some((l) => l.segments.length)) return <EmptyChart height={height} text={empty} />;
  const a = Date.parse(from);
  const span = Math.max(1, Date.parse(to) - a);
  const rowH = (height - 16) / lanes.length;
  const pct = (t: string) => ((Date.parse(t) - a) / span) * 100;
  const near = (l: BandLane) => l.segments.filter((s) => s.state === "near_limit").length;
  return (
    <svg role="img" aria-label={`${label}: ${lanes.map((l) => `${l.label} near the limit ${near(l)} times`).join(", ")}`} viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      {lanes.map((l, i) => (
        <g key={l.label}>
          <rect x={0} y={i * rowH + 4} width={100} height={rowH - 8} rx={1} fill={C.off} />
          {l.segments.map((s) => (
            <rect key={s.from} x={pct(s.from)} y={i * rowH + 4} width={Math.max(0.3, pct(s.to) - pct(s.from))} height={rowH - 8} fill={s.state === "ok" ? C.green : C.amber} opacity={s.state === "ok" ? 0.55 : 1} />
          ))}
        </g>
      ))}
    </svg>
  );
}
export const UsageBands = React.memo(UsageBandsImpl);
