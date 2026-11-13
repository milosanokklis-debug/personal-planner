import Link from "next/link";

import { calHref, dayLabel, dayNumber, groupByDay, monthName } from "@/components/calendar/format";
import { blockTypeOf, isQuiet } from "@/components/calendar/block-type";
import { swatchFill } from "@/components/calendar/tone";
import { monthGrid } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { cn } from "@/lib/utils";

export function YearGrid({ items, date, today, layer }: { items: CalItem[]; date: string; today: string; layer?: string }) {
  const year = date.slice(0, 4);
  const byDay = groupByDay(items);
  const months = Array.from({ length: 12 }, (_, m) => `${year}-${String(m + 1).padStart(2, "0")}-01`);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-4 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {months.map((first) => (
        <section key={first} aria-label={`${monthName(first)} ${year}`} className="flex flex-col gap-2">
          <h3 className="text-md font-semibold">
            <Link
              href={calHref("month", first, layer)}
              className="inline-flex min-h-6 w-fit items-center rounded-md outline-none hover:text-accent focus-visible:ring-2 focus-visible:ring-ring/80"
            >
              {monthName(first)}
            </Link>
          </h3>
          <div className="flex flex-col gap-0.5">
            {monthGrid(first).map((row) => (
              <div
                key={row.days[0]?.date}
                className={cn("grid grid-cols-7 rounded-md", row.band && "bg-band-bg")}
              >
                {row.days.map((cell) => {
                  const isToday = cell.date === today;
                  const dayItems = byDay.get(cell.date) ?? [];
                  const lead = dayItems.find((i) => !isQuiet(blockTypeOf(i).id)) ?? dayItems[0];
                  const dot = lead ? swatchFill(blockTypeOf(lead).id) : "";
                  return (
                    <Link
                      key={cell.date}
                      href={calHref("day", cell.date, layer)}
                      aria-label={dayLabel(cell.date, dayItems)}
                      aria-current={isToday ? "date" : undefined}
                      className={cn(
                        "relative flex h-7 items-center justify-center rounded-full text-xs outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/80",
                        cell.muted ? "text-muted" : "text-foreground",
                        isToday && "ring-2 ring-accent",
                      )}
                    >
                      {dayNumber(cell.date)}
                      {dayItems.length > 0 && !cell.muted && (
                        <span
                          className="absolute bottom-0.5 size-1 rounded-full"
                          style={{ backgroundColor: dot }}
                          aria-hidden="true"
                        />
                      )}
                    </Link>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
