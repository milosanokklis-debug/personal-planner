"use client";

import * as React from "react";
import Link from "next/link";

import { blockTypeOf, isQuiet } from "@/components/calendar/block-type";
import { EditableBlock } from "@/components/calendar/editable-block";
import { rangeFromMinutes } from "@/components/calendar/edit-time";
import { EventChipButton, MoreButton } from "@/components/calendar/event-detail";
import { calHref, dayLabel, dayNumber, weekdayShort } from "@/components/calendar/format";
import { ItemChip } from "@/components/calendar/item-chip";
import { notesFor } from "@/components/calendar/item-notes";
import type { CalNote } from "@/components/calendar/item-notes";
import { dayLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { itemTone } from "@/components/calendar/tone";
import { useBlockEdits } from "@/components/calendar/use-block-edits";
import { cn } from "@/lib/utils";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);
const COL_MIN = 96;
const COMPACT_PX = 40;
/** Free blocks shorter than this render as plain fill; the title stays in the aria-label. */
const FREE_TEXT_MIN_MS = 25 * 60_000;
/** Narrowest lane that still shows a few characters of the title. */
const LANE_MIN_PX = 52;
/** Right gutter kept clear of chips in a day column that has "+N more" pills. */
const MORE_GUTTER_PX = 30;
const MORE_PILL_PX = 28;
const MORE_PILL_MIN_H_PX = 24;
/** Pointer travel (px) before a drag on an empty slot counts as creating a block. */
const CREATE_DRAG_PX = 6;

/** Planner blocks the user can move, resize and delete; imported events never are. */
const isEditable = (item: CalItem) => item.kind === "session" && !isQuiet(blockTypeOf(item).id);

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
  items: sourceItems,
  dates,
  today,
  now,
  layer,
  notes = [],
  onRefresh,
}: {
  items: CalItem[];
  dates: string[];
  today: string;
  now?: Date;
  layer?: string;
  notes?: CalNote[];
  /** Called after a block is saved, created or deleted so the server data reloads. */
  onRefresh?: () => void;
}) {
  const hourPx = useHourPx();
  const edits = useBlockEdits(sourceItems, onRefresh);
  const items = edits.items;
  const [create, setCreate] = React.useState<{ date: string; y0: number; y1: number; pid: number } | null>(null);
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
  const createProps = (date: string) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      // Only a press on the empty column starts a block; chips and blocks handle their own presses.
      if (e.button !== 0 || e.target !== e.currentTarget) return;
      try {
        e.currentTarget.setPointerCapture?.(e.pointerId);
      } catch {
        /* capture is best effort */
      }
      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
      setCreate({ date, y0: y, y1: y, pid: e.pointerId });
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!create || create.date !== date) return;
      const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
      setCreate({ ...create, y1: y });
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      if (!create || create.date !== date) return;
      const c = create;
      setCreate(null);
      try {
        e.currentTarget.releasePointerCapture?.(e.pointerId);
      } catch {
        /* not captured */
      }
      const y1 = e.clientY - e.currentTarget.getBoundingClientRect().top;
      if (Math.abs(y1 - c.y0) < CREATE_DRAG_PX) return;
      const r = rangeFromMinutes(date, (c.y0 / hourPx) * 60, (y1 / hourPx) * 60);
      if (!r) return;
      void edits.create("New block", r).then((err) => err && edits.setError(err));
    },
    onPointerCancel: () => setCreate(null),
  });
  const hasDue = days.some((d) => d.due.length > 0);
  const hasAllDay = days.some((d) => d.allDay.length > 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {edits.error && (
        <p
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 rounded-md border border-danger/40 bg-surface-2 px-3 py-1.5 text-sm text-danger"
        >
          <span className="min-w-0">{edits.error}</span>
          <button
            type="button"
            onClick={edits.clearError}
            className="inline-flex min-h-6 shrink-0 cursor-pointer items-center rounded-sm px-1.5 text-foreground outline-none hover:bg-border-strong focus-visible:ring-2 focus-visible:ring-ring/80 pointer-coarse:min-h-11"
          >
            Dismiss
          </button>
        </p>
      )}
    <div
      ref={scroller}
      data-testid="time-grid-scroll"
      tabIndex={0}
      role="region"
      aria-label={dates.length > 1 ? "Week schedule" : "Day schedule"}
      className="min-h-0 flex-1 overflow-auto overscroll-contain rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/80"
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
                  href={calHref("day", d.date, layer)}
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
              <div key={h} className="pr-2 text-right text-2xs text-muted" style={{ height: hourPx }}>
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
                data-testid={`day-col-${d.date}`}
                {...createProps(d.date)}
                className={cn("relative touch-pan-y border-l border-border", d.date === today && "bg-today-bg")}
                style={{
                  height: 24 * hourPx,
                  backgroundImage: "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                  backgroundSize: `100% ${hourPx}px`,
                }}
              >
                {d.timed.map((p) => {
                  const isFree = isQuiet(blockTypeOf(p.item).id);
                  const geom = {
                    top: p.topPx,
                    height: p.heightPx,
                    left: `calc(${span(p.left)} + 1px)`,
                    width: `calc(${span(p.width)} - 2px)`,
                  };
                  const edges = cn(
                    p.continuesBefore && "rounded-t-none border-t-0",
                    p.continuesAfter && "rounded-b-none border-b-0",
                  );
                  const durMs = Date.parse(p.item.end) - Date.parse(p.item.start);
                  if (isEditable(p.item)) {
                    return (
                      <EditableBlock
                        key={p.item.id}
                        item={p.item}
                        hourPx={hourPx}
                        multiDay={dates.length > 1}
                        compact={p.heightPx < COMPACT_PX}
                        notes={notesFor(notes, p.item.id)}
                        className={cn("absolute z-[1]", edges)}
                        style={geom}
                        onSave={(it, next) => void edits.save(it, next)}
                        onRemove={(it) => void edits.remove(it)}
                      />
                    );
                  }
                  if (isFree && durMs < FREE_TEXT_MIN_MS) {
                    return (
                      <EventChipButton
                        key={p.item.id}
                        item={p.item}
                        compact
                        className={cn("absolute z-0 min-h-0 overflow-hidden px-0 py-0", itemTone(p.item), edges)}
                        style={geom}
                      >
                        <span className="sr-only">{p.item.title}</span>
                      </EventChipButton>
                    );
                  }
                  return (
                    <ItemChip
                      key={p.item.id}
                      item={p.item}
                      compact={p.heightPx < COMPACT_PX}
                      notes={notesFor(notes, p.item.id)}
                      className={cn("absolute", isFree ? "z-0" : "z-[1]", edges)}
                      style={geom}
                    />
                  );
                })}
                {create?.date === d.date && Math.abs(create.y1 - create.y0) >= CREATE_DRAG_PX && (
                  <div
                    aria-hidden="true"
                    data-testid="create-ghost"
                    className="pointer-events-none absolute inset-x-1 z-10 rounded-sm border border-dashed border-accent bg-accent/20"
                    style={{ top: Math.min(create.y0, create.y1), height: Math.abs(create.y1 - create.y0) }}
                  />
                )}
                {d.more.map((m) => {
                  const hidden = m.ids.flatMap((id) => byId.get(id) ?? []);
                  return (
                    <MoreButton
                      key={`${m.topPx}-${m.ids[0]}`}
                      items={hidden}
                      date={d.date}
                      compact
                      className="absolute z-10 py-0.5 before:absolute before:-inset-2.5 before:hidden before:content-[''] pointer-coarse:before:block"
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
    </div>
  );
}
