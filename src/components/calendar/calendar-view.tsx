import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { calHref, longDay } from "@/components/calendar/format";
import { navigate, rangeLabel } from "@/components/calendar/layout";
import type { CalItem, CalView } from "@/components/calendar/layout";
import { CalendarShell } from "@/components/calendar/calendar-shell";
import { LayerToggle } from "@/components/calendar/layer-toggle";
import type { CalLayer } from "@/components/calendar/layer-toggle";
import type { StackQuestion } from "@/components/questions/question-stack";
import { DefaultViewRedirect } from "@/components/calendar/default-view-redirect";
import { buttonVariants } from "@/components/ui/button";
import type { DaySession } from "@/lib/todos";
import { cn } from "@/lib/utils";

export type CalendarViewProps = {
  view: CalView;
  date: string;
  today: string;
  items: CalItem[];
  sessions?: DaySession[];
  explicitView?: boolean;
  layer?: CalLayer;
  questions?: StackQuestion[];
};

const TABS: { view: CalView; label: string }[] = [
  { view: "day", label: "Day" },
  { view: "week", label: "Week" },
  { view: "month", label: "Month" },
  { view: "year", label: "Year" },
];

export function CalendarView({ view, date, today, items, sessions = [], explicitView = true, layer = "plan", questions = [] }: CalendarViewProps) {
  const nav = "size-9";

  return (
    <div
      className={cn("flex h-full min-h-0 min-w-0 flex-col", !explicitView && "max-md:invisible")}
      data-pending={explicitView ? undefined : ""}
    >
      {!explicitView && (
        <noscript>
          <style>{"[data-pending]{visibility:visible !important}"}</style>
        </noscript>
      )}
      {!explicitView && <DefaultViewRedirect date={date} explicitView={false} />}
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-2 md:flex-nowrap">
        <Link
          href={calHref(view, today, layer)}
          className={cn(buttonVariants({ variant: "outline" }), "min-h-9 rounded-pill")}
        >
          Today
        </Link>
        <Link
          href={calHref(view, navigate(view, date, -1), layer)}
          aria-label={`Previous ${view}`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
        >
          <ChevronLeft aria-hidden="true" />
        </Link>
        <Link
          href={calHref(view, navigate(view, date, 1), layer)}
          aria-label={`Next ${view}`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
        >
          <ChevronRight aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 truncate text-lg font-semibold">{view === "day" ? longDay(date) : rangeLabel(view, date)}</h1>
        <div className="ml-auto flex shrink-0 flex-wrap items-center gap-2">
        <LayerToggle layer={layer} view={view} date={date} />
        <nav
          aria-label="Calendar view"
          className="inline-flex w-fit shrink-0 items-center gap-1 rounded-pill border border-border bg-surface p-1"
        >
          {TABS.map((t) => {
            const active = t.view === view;
            return (
              <Link
                key={t.view}
                href={calHref(t.view, date, layer)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-8 items-center justify-center rounded-pill border border-transparent px-3 py-1 text-md font-medium whitespace-nowrap text-muted transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
                  active && "border-border-strong bg-surface-2 text-foreground",
                )}
              >
                {t.label}
              </Link>
            );
          })}
        </nav>
        </div>
      </div>

      {items.length === 0 && sessions.length === 0 && (
        <p
          data-testid="calendar-empty"
          className="mb-2 shrink-0 rounded-md border border-dashed border-border-strong px-3 py-1.5 text-sm text-muted"
        >
          Nothing scheduled in this range.{" "}
          <Link href="/settings" className="underline underline-offset-4 hover:text-foreground">
            Connect Google Calendar
          </Link>
          , or plan a session to see it here.
        </p>
      )}
      <CalendarShell view={view} date={date} today={today} items={items} sessions={sessions} questions={questions} />
    </div>
  );
}
