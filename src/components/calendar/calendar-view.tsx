import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";

import { calHref, longDay } from "@/components/calendar/format";
import { navigate, rangeLabel } from "@/components/calendar/layout";
import type { CalItem, CalView } from "@/components/calendar/layout";
import { CalendarActions } from "@/components/calendar/calendar-actions";
import type { CalNote } from "@/components/calendar/item-notes";
import { CalendarShell } from "@/components/calendar/calendar-shell";
import { LayerToggle, PILL_GROUP, PILL_LINK } from "@/components/calendar/layer-toggle";
import type { CalLayer } from "@/components/calendar/layer-toggle";
import { DefaultViewRedirect } from "@/components/calendar/default-view-redirect";
import { LaneFilter } from "@/components/ops/lane-filter";
import type { Lane } from "@/lib/ops/lane";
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
  /** Ops-block lane filter (?lane=); null shows both. */
  lane?: Lane | null;
  notes?: CalNote[];
};

const TABS: { view: CalView; label: string }[] = [
  { view: "day", label: "Day" },
  { view: "week", label: "Week" },
  { view: "month", label: "Month" },
  { view: "year", label: "Year" },
];

export function CalendarView({ view, date, today, items, sessions = [], explicitView = true, layer = "plan", lane = null, notes = [] }: CalendarViewProps) {
  const nav = "size-9 pointer-coarse:size-11";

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
      <div className="flex shrink-0 flex-wrap items-center gap-2 pb-2">
        <Link
          href={calHref(view, today, layer, lane)}
          className={cn(buttonVariants({ variant: "outline" }), "min-h-9 rounded-pill pointer-coarse:min-h-11")}
        >
          Today
        </Link>
        <Link
          href={calHref(view, navigate(view, date, -1), layer, lane)}
          aria-label={`Previous ${view}`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
        >
          <ChevronLeft aria-hidden="true" />
        </Link>
        <Link
          href={calHref(view, navigate(view, date, 1), layer, lane)}
          aria-label={`Next ${view}`}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), nav)}
        >
          <ChevronRight aria-hidden="true" />
        </Link>
        <h1 className="min-w-0 truncate text-lg font-semibold">{view === "day" ? longDay(date) : rangeLabel(view, date)}</h1>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {(view === "day" || view === "week") && <CalendarActions date={date} today={today} />}
        <LayerToggle layer={layer} view={view} date={date} lane={lane} />
        <LaneFilter lane={lane} hrefs={{ all: calHref(view, date, layer), work: calHref(view, date, layer, "work"), personal: calHref(view, date, layer, "personal") }} />
        <nav
          aria-label="Calendar view"
          className={PILL_GROUP}
        >
          {TABS.map((t) => {
            const active = t.view === view;
            return (
              <Link
                key={t.view}
                href={calHref(t.view, date, layer, lane)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  PILL_LINK,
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
      <CalendarShell layer={layer} view={view} date={date} today={today} items={items} sessions={sessions} notes={notes} />
    </div>
  );
}
