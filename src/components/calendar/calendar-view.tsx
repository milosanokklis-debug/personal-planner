import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { calHref, hoursOf, isDone, isSession, longDay } from "@/components/calendar/format";
import { navigate, rangeLabel, weekLayout } from "@/components/calendar/layout";
import type { CalItem, CalView } from "@/components/calendar/layout";
import { DayView } from "@/components/calendar/day-view";
import { DefaultViewRedirect } from "@/components/calendar/default-view-redirect";
import { MonthGrid } from "@/components/calendar/month-grid";
import { WeekGrid } from "@/components/calendar/week-grid";
import { YearGrid } from "@/components/calendar/year-grid";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { DaySession } from "@/lib/todos";
import { cn } from "@/lib/utils";

export type CalendarViewProps = {
  view: CalView;
  date: string;
  today: string;
  items: CalItem[];
  sessions?: DaySession[];
  explicitView?: boolean;
};

const TABS: { view: CalView; label: string }[] = [
  { view: "day", label: "Day" },
  { view: "week", label: "Week" },
  { view: "month", label: "Month" },
  { view: "year", label: "Year" },
];

function weekStats(items: CalItem[], date: string) {
  const seen = new Map<string, CalItem>();
  for (const d of weekLayout(items, date).days) {
    for (const it of d.allDay) seen.set(it.id, it);
    for (const t of d.timed) seen.set(t.item.id, t.item);
  }
  const week = [...seen.values()];
  const sessions = week.filter(isSession);
  return {
    events: week.length - sessions.length,
    hours: sessions.reduce((n, i) => n + hoursOf(i), 0),
    done: sessions.filter(isDone).length,
  };
}

export function CalendarView({ view, date, today, items, sessions = [], explicitView = true }: CalendarViewProps) {
  const stats = weekStats(items, date);
  const stat = [
    { label: view === "day" ? "Events this day" : "Events this week", value: String(stats.events) },
    { label: "Planned hours", value: `${Math.round(stats.hours * 10) / 10} h` },
    { label: "Sessions done", value: String(stats.done) },
  ];
  const nav = "size-10 border border-border-strong";

  return (
    <div
      className={cn("flex min-w-0 flex-col gap-6", !explicitView && "max-md:invisible")}
      data-pending={explicitView ? undefined : ""}
    >
      {!explicitView && (
        <noscript>
          <style>{"[data-pending]{visibility:visible !important}"}</style>
        </noscript>
      )}
      {!explicitView && <DefaultViewRedirect date={date} explicitView={false} />}
      <div className="grid grid-cols-3 gap-2 md:gap-4">
        {stat.map((s) => (
          <Card key={s.label} variant="stat" className="gap-1 max-md:p-3">
            <CardDescription className="max-md:text-xs">{s.label}</CardDescription>
            <p className="text-lg font-semibold md:text-xl">{s.value}</p>
          </Card>
        ))}
      </div>

      <Card className="min-w-0">
        <CardHeader className="flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <CalendarDays aria-hidden="true" className="size-5 text-accent" />
            <CardTitle className="text-xl">{view === "day" ? longDay(date) : rangeLabel(view, date)}</CardTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={calHref(view, navigate(view, date, -1))}
              aria-label={`Previous ${view}`}
              className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
            >
              <ChevronLeft aria-hidden="true" />
            </Link>
            <Link
              href={calHref(view, today)}
              className={cn(buttonVariants({ variant: "outline" }), "min-h-10 rounded-pill")}
            >
              Today
            </Link>
            <Link
              href={calHref(view, navigate(view, date, 1))}
              aria-label={`Next ${view}`}
              className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
            >
              <ChevronRight aria-hidden="true" />
            </Link>
            <nav
              aria-label="Calendar view"
              className="inline-flex w-fit items-center gap-1 rounded-pill border border-border bg-surface p-1"
            >
              {TABS.map((t) => {
                const active = t.view === view;
                return (
                  <Link
                    key={t.view}
                    href={calHref(t.view, date)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "inline-flex items-center justify-center rounded-pill border border-transparent px-4 py-2 min-h-10 text-md font-medium whitespace-nowrap text-muted transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
                      active && "border-border-strong bg-surface-2 text-foreground",
                    )}
                  >
                    {t.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        </CardHeader>

        <CardContent className="min-w-0">
          {items.length === 0 && sessions.length === 0 && (
            <p
              data-testid="calendar-empty"
              className="mb-4 rounded-lg border border-dashed border-border-strong px-4 py-3 text-md text-muted"
            >
              Nothing scheduled in this range.{" "}
              <Link href="/settings" className="underline underline-offset-4 hover:text-foreground">
                Connect Google Calendar
              </Link>
              , or plan a session to see it here.
            </p>
          )}
          {view === "month" ? (
            <MonthGrid items={items} date={date} today={today} />
          ) : view === "year" ? (
            <YearGrid items={items} date={date} today={today} />
          ) : view === "day" ? (
            <DayView items={items} date={date} today={today} sessions={sessions} />
          ) : (
            <WeekGrid items={items} date={date} today={today} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
