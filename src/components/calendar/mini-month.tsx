"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { dayNumber, longDay } from "@/components/calendar/format";
import { miniMonthGrid } from "@/components/calendar/rail-filter";
import { cn } from "@/lib/utils";

const DOW = ["M", "T", "W", "T", "F", "S", "S"];

const shiftMonth = (month: string, delta: number): string => {
  const d = new Date(Date.parse(`${month}-01T00:00:00Z`));
  d.setUTCMonth(d.getUTCMonth() + delta);
  return d.toISOString().slice(0, 7);
};

const monthTitle = (month: string) =>
  new Date(Date.parse(`${month}-01T00:00:00Z`)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export function MiniMonth({ date, today, layer }: { date: string; today: string; layer?: string }) {
  const [month, setMonth] = useState(date.slice(0, 7));
  const [seen, setSeen] = useState(date);
  // Follow the main calendar when its date changes (render-time reset, no effect).
  if (seen !== date) {
    setSeen(date);
    setMonth(date.slice(0, 7));
  }
  const rows = miniMonthGrid(`${month}-01`, date, today, layer);
  const nav = "inline-flex size-7 items-center justify-center rounded-md text-muted outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60";

  return (
    <section aria-label="Mini calendar" className="flex flex-col gap-1">
      <div className="flex items-center gap-1">
        <h2 className="min-w-0 flex-1 truncate px-1 text-md font-semibold">{monthTitle(month)}</h2>
        <button type="button" aria-label="Previous month" className={nav} onClick={() => setMonth(shiftMonth(month, -1))}>
          <ChevronLeft className="size-4" aria-hidden="true" />
        </button>
        <button type="button" aria-label="Next month" className={nav} onClick={() => setMonth(shiftMonth(month, 1))}>
          <ChevronRight className="size-4" aria-hidden="true" />
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-muted" aria-hidden="true">
        {DOW.map((d, i) => (
          <div key={i} className="py-1">
            {d}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-0.5">
        {rows.map((row) => (
          <div key={row[0].date} className="grid grid-cols-7 gap-0.5">
            {row.map((day) => (
              <Link
                key={day.date}
                href={day.href}
                aria-label={longDay(day.date)}
                aria-current={day.isSelected ? "page" : day.isToday ? "date" : undefined}
                prefetch={false}
                className={cn(
                  "flex size-8 items-center justify-center justify-self-center rounded-full text-xs outline-none hover:bg-surface-2 focus-visible:ring-2 focus-visible:ring-ring/60",
                  !day.inMonth && "text-subtle",
                  day.isToday && "ring-2 ring-accent",
                  day.isSelected && "bg-accent font-semibold text-primary-foreground hover:bg-accent",
                )}
              >
                {dayNumber(day.date)}
              </Link>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
