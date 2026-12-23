"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { addDays, buildMonthGrid, CALENDAR_MODES, shiftDate, viewRange, type CalendarItem, type CalendarMode as View } from "@/lib/life/calendar";
import { cn } from "@/lib/utils";

import { DayColumn, type DayEvent } from "./day-column";
import { EventChip } from "./event-chip";

export type CalendarState = "loading" | "empty" | "error" | "success";

export type CalendarViewProps = {
  state: CalendarState;
  view: View;
  date: string;
  today: string;
  tz: string;
  items?: CalendarItem[];
  onRetry?: () => void;
};

const VIEW_LABEL: Record<View, string> = { day: "Day", week: "Week", month: "Month" };
const MONTH_CELL_MAX = 3;
const outline = "border-lf-border text-lf-text hover:bg-lf-surface-2 focus-visible:outline-lf-focus";

const utc = (opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...opts, timeZone: "UTC" });
const fmtLong = utc({ weekday: "long", month: "long", day: "numeric", year: "numeric" });
const fmtMonth = utc({ month: "long", year: "numeric" });
const fmtShort = utc({ month: "short", day: "numeric" });
const fmtDayName = utc({ weekday: "short" });
const asDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
const dayLabel = (day: string) => `${fmtDayName.format(asDate(day))} ${Number(day.slice(8))}`;

function rangeLabel(view: View, date: string): string {
  if (view === "day") return fmtLong.format(asDate(date));
  if (view === "month") return fmtMonth.format(asDate(date));
  const { from, to } = viewRange("week", date);
  const last = addDays(to, -1);
  const [fy, ly] = [from.slice(0, 4), last.slice(0, 4)];
  const end = from.slice(0, 7) === last.slice(0, 7) ? String(Number(last.slice(8))) : fmtShort.format(asDate(last));
  return fy === ly ? `${fmtShort.format(asDate(from))} – ${end}, ${ly}` : `${fmtShort.format(asDate(from))}, ${fy} – ${end}, ${ly}`;
}

function toEvents(items: CalendarItem[], day: string, tz: string): DayEvent[] {
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
  return items
    .filter((i) => i.days.includes(day))
    .map((i) => ({ id: `${i.kind}:${i.id}`, title: i.title, time: i.allDay ? "All day" : time.format(new Date(i.start)).replace(/ /g, " ") }));
}

export function CalendarView({ state, view: initialView, date: initialDate, today, tz, items = [], onRetry }: CalendarViewProps) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  const [date, setDate] = useState(initialDate);
  const [seen, setSeen] = useState({ view: initialView, date: initialDate });
  if (seen.view !== initialView || seen.date !== initialDate) {
    setSeen({ view: initialView, date: initialDate });
    setView(initialView);
    setDate(initialDate);
  }
  const [pending, startTransition] = useTransition();

  function go(nextView: View, nextDate: string) {
    setView(nextView);
    setDate(nextDate);
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    startTransition(() => router.push(`?${new URLSearchParams({ view: nextView, date: nextDate, tz: browserTz })}`));
  }

  const shown: CalendarState = pending ? "loading" : state;
  const { from, to } = viewRange(view, date);
  const days: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) days.push(d);

  return (
    <section aria-label="Calendar" data-view={view} data-state={shown} className="flex min-w-0 flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={view} onValueChange={(v) => go(v as View, date)}>
          <TabsList aria-label="Calendar view" className="border-lf-border bg-lf-surface">
            {CALENDAR_MODES.map((v) => (
              <TabsTrigger
                key={v}
                value={v}
                aria-controls={undefined}
                className="text-lf-muted hover:text-lf-text focus-visible:ring-lf-focus data-[state=active]:border-lf-border data-[state=active]:bg-lf-surface-2 data-[state=active]:text-lf-text"
              >
                {VIEW_LABEL[v]}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" className={outline} onClick={() => go(view, shiftDate(view, date, -1))}>
            Previous
          </Button>
          <Button variant="outline" size="sm" className={outline} onClick={() => go(view, today)}>
            Today
          </Button>
          <Button variant="outline" size="sm" className={outline} onClick={() => go(view, shiftDate(view, date, 1))}>
            Next
          </Button>
        </div>
        <h2 aria-live="polite" className="text-lg font-semibold text-lf-text">
          {rangeLabel(view, date)}
        </h2>
      </div>

      {shown === "loading" ? (
        <CalendarSkeleton />
      ) : shown === "error" ? (
        <div role="alert" className="flex flex-col items-start gap-2 rounded-md border border-lf-danger bg-lf-surface p-4 text-sm text-lf-danger">
          <span>Couldn&apos;t load your calendar.</span>
          <Button variant="outline" size="sm" className={outline} onClick={onRetry ?? (() => router.refresh())}>
            Retry
          </Button>
        </div>
      ) : shown === "empty" ? (
        <p className="rounded-md border border-lf-border bg-lf-surface p-4 text-sm text-lf-subtle">Nothing scheduled this {view}.</p>
      ) : view === "month" ? (
        <MonthView date={date} today={today} tz={tz} items={items} label={rangeLabel(view, date)} />
      ) : (
        <div className={cn("grid grid-cols-1 gap-2", view === "week" && "md:grid-cols-7")}>
          {days.map((d) => (
            <DayColumn key={d} label={dayLabel(d)} today={d === today} events={toEvents(items, d, tz)} />
          ))}
        </div>
      )}
    </section>
  );
}

export function CalendarSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading calendar" className="grid grid-cols-1 gap-2 md:grid-cols-3">
      {[0, 1, 2].map((i) => (
        <DayColumn key={i} label="Loading" loading />
      ))}
    </div>
  );
}

function MonthView({ date, today, tz, items, label }: { date: string; today: string; tz: string; items: CalendarItem[]; label: string }) {
  const weeks = buildMonthGrid(date, items);
  const agenda = weeks.flat().filter((c) => c.inMonth && c.items.length > 0);
  return (
    <>
      <table aria-label={label} className="hidden w-full table-fixed border-collapse md:table">
        <thead>
          <tr>
            {weeks[0].map((c) => (
              <th key={c.date} scope="col" className="p-2 text-left text-sm font-medium text-lf-muted">
                {fmtDayName.format(asDate(c.date))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((w) => (
            <tr key={w[0].date}>
              {w.map((c) => {
                const events = toEvents(c.items, c.date, tz);
                return (
                  <td key={c.date} data-today={c.date === today || undefined} className="h-28 border border-lf-border bg-lf-surface p-1 align-top">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className={cn("text-sm", c.date === today ? "font-semibold text-lf-accent" : c.inMonth ? "text-lf-text" : "text-lf-subtle")}>
                        {Number(c.date.slice(8))}
                      </span>
                      {events.slice(0, MONTH_CELL_MAX).map((e) => (
                        <EventChip key={e.id} title={e.title} time={e.time} className="px-2 py-1" />
                      ))}
                      {events.length > MONTH_CELL_MAX ? <span className="text-sm text-lf-muted">+{events.length - MONTH_CELL_MAX} more</span> : null}
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul aria-label="Agenda" className="flex flex-col gap-2 md:hidden">
        {agenda.map((c) => (
          <li key={c.date}>
            <DayColumn label={dayLabel(c.date)} today={c.date === today} events={toEvents(c.items, c.date, tz)} />
          </li>
        ))}
        {agenda.length === 0 ? <li className="text-sm text-lf-subtle">Nothing scheduled this month.</li> : null}
      </ul>
    </>
  );
}
