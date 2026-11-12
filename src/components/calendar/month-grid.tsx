import Link from "next/link";

import { calHref, dayLabel, dayNumber, groupByDay, isSession } from "@/components/calendar/format";
import { MoreButton } from "@/components/calendar/event-detail";
import { ItemChip } from "@/components/calendar/item-chip";
import { monthGrid } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { cn } from "@/lib/utils";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function MonthGrid({ items, date, today, layer }: { items: CalItem[]; date: string; today: string; layer?: string }) {
  const rows = monthGrid(date);
  const byDay = groupByDay(items);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
      <div className="grid grid-cols-7 gap-1 px-1 text-center text-xs text-muted">
        {DOW.map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      {rows.map((row) => (
        <div
          key={row.days[0]?.date}
          className={cn("grid min-h-28 flex-1 grid-cols-7 gap-1 rounded-xl p-1", row.band && "bg-band-bg")}
        >
          {row.days.map((cell, i) => {
            const isToday = cell.date === today;
            const isSelected = cell.date === date;
            const dayItems = byDay.get(cell.date) ?? [];
            const bandEnd = row.band && (i === 0 || i === 6);
            return (
              <div
                key={cell.date}
                className={cn(
                  "relative flex min-h-0 min-w-0 flex-col gap-1 overflow-y-auto rounded-lg p-1.5",
                  cell.muted && "text-muted",
                  isSelected && "ring-1 ring-inset ring-border-strong bg-surface-2",
                )}
              >
                <Link
                  href={calHref("day", cell.date, layer)}
                  aria-label={dayLabel(cell.date, dayItems)}
                  aria-current={isToday ? "date" : undefined}
                  className="flex min-h-11 min-w-11 w-fit flex-col items-center justify-center gap-1 rounded-md outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/80 sm:min-h-0 sm:min-w-0 sm:items-start sm:justify-start"
                >
                  <span
                    className={cn(
                      "flex size-7 items-center justify-center rounded-full text-md",
                      bandEnd && "bg-accent font-semibold text-primary-foreground",
                      isToday && "ring-2 ring-accent ring-offset-2 ring-offset-canvas",
                    )}
                  >
                    {dayNumber(cell.date)}
                  </span>
                  <span className="flex items-center gap-0.5 sm:hidden" aria-hidden="true">
                    {dayItems.slice(0, 3).map((it) =>
                      isSession(it) ? (
                        <span key={it.id} className="size-1.5 rounded-full border border-accent" />
                      ) : (
                        <span key={it.id} className="size-1.5 rounded-full bg-accent" />
                      ),
                    )}
                  </span>
                </Link>
                <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                  {dayItems.slice(0, 2).map((it) => (
                    <ItemChip key={it.id} item={it} />
                  ))}
                  {dayItems.length > 2 && <MoreButton items={dayItems.slice(2)} date={cell.date} />}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
