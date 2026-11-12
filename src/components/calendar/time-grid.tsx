"use client";

import * as React from "react";
import Link from "next/link";

import { MoreButton } from "@/components/calendar/event-detail";
import { calHref, dayLabel, dayNumber, weekdayShort } from "@/components/calendar/format";
import { ItemChip } from "@/components/calendar/item-chip";
import { dayLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { cn } from "@/lib/utils";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);
const COL_MIN = 96;
const COMPACT_PX = 40;
/** Narrowest lane that still shows a few characters of the title. */
const LANE_MIN_PX = 52;
/** Right gutter kept clear of chips in a day column that has "+N more" pills. */
const MORE_GUTTER_PX = 30;
const MORE_PILL_PX = 28;
const MORE_PILL_MIN_H_PX = 22;

const etHourFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit",
});
const etHour = (d: Date) => Number(etHourFmt.formatToParts(d).find((p) => p.type === "hour")?.value ?? 0) % 24;

const MD = "(min-width: 768px)";
const subscribe = (cb: () => void) => {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mq = window.matchMedia(MD);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};
const hourPxNow = () => (typeof window === "undefined" || !window.matchMedia || window.matchMedia(MD).matches ? 56 : 48);

/** 56px per hour at md and up, 48px below; 56 when matchMedia is unavailable. */
function useHourPx() {
  return React.useSyncExternalStore(subscribe, hourPxNow, () => 56);
}

/** Scrollable time grid for one or more ET days: sticky headers, Due strip, All-day row, timed columns. */
export function TimeGrid({
  items,
  dates,
  today,
  now,
}: {
  items: CalItem[];
  dates: string[];
  today: string;
  now?: Date;
}) {
  const hourPx = useHourPx();
  const scroller = React.useRef<HTMLDivElement>(null);
  const key = dates.join(",");
  const days = React.useMemo(() => dates.map((d) => dayLayout(items, d, hourPx)), [items, dates, hourPx]);
  const byId = React.useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  // Layout the scroll position was last set for.
  const applied = React.useRef<{ key: string; today: string; hourPx: number } | null>(null);

  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const prev = applied.current;
    applied.current = { key, today, hourPx };
    // Same dates and today: only the row height changed, so keep the same time in view.
    if (prev && prev.key === key && prev.today === today) {
      if (prev.hourPx !== hourPx) el.scrollTop = (el.scrollTop * hourPx) / prev.hourPx;
      return;
    }
    let hour = 8;
    if (dates.includes(today)) hour = Math.max(8, etHour(now ?? new Date()));
    el.scrollTop = (hour - 1) * hourPx;
    // `key` stands for `dates`; `now` is read once per view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, today, hourPx]);

  // A column with side-by-side chips grows so each lane keeps a legible slice of its title.
  const colMin = (d: (typeof days)[number]) => {
    const lanes = d.timed.reduce((m, p) => Math.max(m, p.lanes), 1);
    return Math.max(COL_MIN, lanes * LANE_MIN_PX + (d.more.length ? MORE_GUTTER_PX : 0));
  };
  const cols = `3.5rem ${days.map((d) => `minmax(${colMin(d)}px, 1fr)`).join(" ")}`;
  const hasDue = days.some((d) => d.due.length > 0);
  const hasAllDay = days.some((d) => d.allDay.length > 0);

  return (
    <div
      ref={scroller}
      data-testid="time-grid-scroll"
      tabIndex={0}
      role="region"
      aria-label={dates.length > 1 ? "Week schedule" : "Day schedule"}
      className="overflow-auto overscroll-contain rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/80"
      style={{ maxHeight: "calc(100dvh - 12rem)" }}
    >
      <div style={{ minWidth: `calc(3.5rem + ${dates.length * COL_MIN}px)` }}>
        <div className="sticky top-0 z-20 bg-surface">
          <div className="grid border-b border-border" style={{ gridTemplateColumns: cols }}>
            <div className="sticky left-0 z-10 bg-surface" />
            {days.map((d) => {
              const isToday = d.date === today;
              return (
                <Link
                  key={d.date}
                  href={calHref("day", d.date)}
                  aria-label={dayLabel(d.date, [...d.allDay, ...d.timed.map((t) => t.item)])}
                  aria-current={isToday ? "date" : undefined}
                  className="flex flex-col items-center gap-1 rounded-md py-2 outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/80"
                >
                  <span className="text-xs text-muted">{weekdayShort(d.date)}</span>
                  <span
                    className={cn(
                      "flex size-8 items-center justify-center rounded-full text-body font-medium",
                      isToday && "bg-accent text-primary-foreground",
                    )}
                  >
                    {dayNumber(d.date)}
                  </span>
                </Link>
              );
            })}
          </div>

          {hasDue && (
            <div
              role="region"
              aria-label="Due"
              className="grid border-b border-border"
              style={{ gridTemplateColumns: cols }}
            >
              <div className="sticky left-0 z-10 bg-surface px-2 py-1.5 text-right text-2xs text-muted">Due</div>
              {days.map((d) => (
                <div key={d.date} className="flex min-w-0 flex-col gap-1 border-l border-border p-1">
                  {d.due.map((it) => (
                    <ItemChip key={it.id} item={it} />
                  ))}
                </div>
              ))}
            </div>
          )}

          {hasAllDay && (
            <div
              role="group"
              aria-label="All-day"
              className="grid border-b border-border"
              style={{ gridTemplateColumns: cols }}
            >
              <div className="sticky left-0 z-10 bg-surface px-2 py-1.5 text-right text-2xs text-muted">All-day</div>
              {days.map((d) => (
                <div key={d.date} className="flex min-w-0 flex-col gap-1 border-l border-border p-1">
                  {d.allDay.map((it) => (
                    <ItemChip key={it.id} item={it} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="grid" style={{ gridTemplateColumns: cols }}>
          <div className="sticky left-0 z-10 flex flex-col bg-surface">
            {HOURS.map((h) => (
              <div key={h} className="pr-2 text-right text-2xs text-subtle" style={{ height: hourPx }}>
                <span className="relative -top-2">{hourLabel(h)}</span>
              </div>
            ))}
          </div>
          {days.map((d) => {
            // Chips share the column minus the gutter only when the column has "+N more" pills.
            const hasMore = d.more.length > 0;
            const span = (f: number) => (hasMore ? `(100% - ${MORE_GUTTER_PX}px) * ${f}` : `${f * 100}%`);
            return (
              <div
                key={d.date}
                className={cn("relative border-l border-border", d.date === today && "bg-accent-band")}
                style={{
                  height: 24 * hourPx,
                  backgroundImage: "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                  backgroundSize: `100% ${hourPx}px`,
                }}
              >
                {d.timed.map((p) => (
                  <ItemChip
                    key={p.item.id}
                    item={p.item}
                    compact={p.heightPx < COMPACT_PX}
                    className={cn(
                      "absolute",
                      p.continuesBefore && "rounded-t-none border-t-0",
                      p.continuesAfter && "rounded-b-none border-b-0",
                    )}
                    style={{
                      top: p.topPx,
                      height: p.heightPx,
                      left: `calc(${span(p.left)} + 1px)`,
                      width: `calc(${span(p.width)} - 2px)`,
                    }}
                  />
                ))}
                {d.more.map((m) => {
                  const hidden = m.ids.flatMap((id) => byId.get(id) ?? []);
                  return (
                    <MoreButton
                      key={`${m.topPx}-${m.ids[0]}`}
                      items={hidden}
                      date={d.date}
                      compact
                      className="absolute z-10 truncate py-0.5"
                      style={{
                        top: m.topPx,
                        left: `calc(100% - ${MORE_GUTTER_PX - 1}px)`,
                        width: MORE_PILL_PX,
                        minHeight: MORE_PILL_MIN_H_PX,
                      }}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
