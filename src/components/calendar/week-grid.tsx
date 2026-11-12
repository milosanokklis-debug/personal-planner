import Link from "next/link";

import { calHref, dayLabel, dayNumber, weekdayShort } from "@/components/calendar/format";
import { DoneMark, ItemChip, itemTone } from "@/components/calendar/item-chip";
import { formatTime, weekLayout } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { cn } from "@/lib/utils";

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => (h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);

/** Week (7 columns) or day (1 column) time grid. */
export function WeekGrid({
  items,
  date,
  today,
  single,
}: {
  items: CalItem[];
  date: string;
  today: string;
  single?: boolean;
}) {
  const all = weekLayout(items, date).days;
  const days = single ? all.filter((d) => d.date === date) : all;
  const cols = `3.5rem repeat(${days.length}, minmax(0, 1fr))`;
  const hasAllDay = days.some((d) => d.allDay.length > 0);

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label="Week schedule"
      className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-ring"
    >
      <div className={single ? "min-w-[320px]" : "min-w-[760px]"}>
        <div className="grid border-b border-border" style={{ gridTemplateColumns: cols }}>
          <div />
          {days.map((d) => {
            const isToday = d.date === today;
            return (
              <Link
                key={d.date}
                href={calHref("day", d.date)}
                aria-label={dayLabel(d.date, [...d.allDay, ...d.timed.map((t) => t.item)])}
                aria-current={isToday ? "date" : undefined}
                className="flex flex-col items-center gap-1 rounded-md py-2 hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-ring"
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

        {hasAllDay && (
          <div className="grid border-b border-border" style={{ gridTemplateColumns: cols }}>
            <div className="px-2 py-1.5 text-right text-2xs text-subtle">all-day</div>
            {days.map((d) => (
              <div key={d.date} className="flex min-w-0 flex-col gap-1 border-l border-border p-1">
                {d.allDay.map((it) => (
                  <ItemChip key={it.id} item={it} />
                ))}
              </div>
            ))}
          </div>
        )}

        <div className="grid" style={{ gridTemplateColumns: cols }}>
          <div className="sticky left-0 z-10 flex flex-col bg-surface">
            {HOURS.map((h) => (
              <div key={h} className="h-12 pr-2 text-right text-2xs text-subtle">
                <span className="relative -top-2">{h === 0 ? "" : hourLabel(h)}</span>
              </div>
            ))}
          </div>
          {days.map((d) => (
            <div
              key={d.date}
              className={cn("relative h-[1152px] border-l border-border", d.date === today && "bg-accent-band")}
              style={{
                backgroundImage: "linear-gradient(to bottom, var(--border) 1px, transparent 1px)",
                backgroundSize: "100% 48px",
              }}
            >
              {d.timed.map(({ item, top, height, lane, lanes }) => (
                <div
                  key={item.id}
                  title={`${item.title}, ${formatTime(item.start)}`}
                  className={cn(
                    "absolute overflow-hidden rounded-sm border px-1.5 py-0.5 text-2xs",
                    itemTone(item),
                    item.kind === "session" && "border-dashed",
                  )}
                  style={{
                    top: `${top}%`,
                    height: `max(${height}%, 18px)`,
                    left: `calc(${(lane / lanes) * 100}% + 1px)`,
                    width: `calc(${100 / lanes}% - 2px)`,
                  }}
                >
                  <div className="truncate font-medium">
                    {item.title}
                    <DoneMark item={item} />
                  </div>
                  <div className="truncate text-subtle">{formatTime(item.start)}</div>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
