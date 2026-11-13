"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { blockTypeOf } from "@/components/calendar/block-type";
import { ItemNotes } from "@/components/calendar/item-notes";
import type { CalNote } from "@/components/calendar/item-notes";
import { DayView } from "@/components/calendar/day-view";
import type { CalItem, CalView } from "@/components/calendar/layout";
import { LeftRail } from "@/components/calendar/left-rail";
import { MonthGrid } from "@/components/calendar/month-grid";
import { filterHiddenTypes, railTypes } from "@/components/calendar/rail-filter";
import { WeekGrid } from "@/components/calendar/week-grid";
import { YearGrid } from "@/components/calendar/year-grid";
import type { DaySession } from "@/lib/todos";

const HIDDEN_KEY = "golem.cal.hidden-types";
const COLLAPSED_KEY = "golem.cal.rail.collapsed";

type CalendarShellProps = {
  view: CalView;
  date: string;
  today: string;
  layer?: string;
  items: CalItem[];
  sessions?: DaySession[];
  notes?: CalNote[];
};

export function CalendarShell({ view, date, today, layer, items, sessions = [], notes = [] }: CalendarShellProps) {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [collapsed, setCollapsed] = useState(false);
  // null until matchMedia is read, so the rail filter never applies on a guess.
  const [wide, setWide] = useState<boolean | null>(null);
  const router = useRouter();
  const refresh = useCallback(() => router.refresh(), [router]);

  // Refresh server data when the tab regains focus (debounced, at most once per 2s).
  useEffect(() => {
    let last = 0;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - last < 2000) return;
      last = now;
      router.refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  // Persisted state loads after mount so server and first client render match.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]");
      if (Array.isArray(raw)) setHidden(new Set(raw.filter((x): x is string => typeof x === "string")));
    } catch {
      /* storage unavailable or corrupt: keep defaults */
    }
    try {
      setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "1");
    } catch {
      /* storage unavailable: keep defaults */
    }
  }, []);

  // The rail is hidden below md, so the filter only applies at md and up.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      setWide(true);
      return;
    }
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const toggle = (id: string) => {
    const next = new Set(hidden);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify([...next]));
    } catch {
      /* ignore */
    }
  };

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  const types = useMemo(() => railTypes(items), [items]);
  const visible = useMemo(() => (wide ? filterHiddenTypes(items, hidden) : items), [items, hidden, wide]);

  const visibleSessions = useMemo(() => (wide ? sessions.filter((s) => !hidden.has(blockTypeOf({ ...s, kind: "session", allDay: false } as unknown as CalItem).id)) : sessions), [sessions, hidden, wide]);

  // To-do and goal notes whose item is not on the calendar (e.g. "did not fit this week") stay visible as plain text.
  const unplaced = useMemo(() => {
    const ids = new Set(items.map((i) => i.id));
    return notes.filter((n) => !n.ref.startsWith("event:") && !ids.has(n.ref.slice(n.ref.indexOf(":") + 1)));
  }, [items, notes]);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-3">
      <div className="hidden min-h-0 shrink-0 flex-col gap-2 md:flex">
        <button
          type="button"
          aria-label={collapsed ? "Show calendar sidebar" : "Hide calendar sidebar"}
          aria-expanded={!collapsed}
          onClick={toggleCollapsed}
          className="inline-flex size-8 items-center justify-center rounded-md text-muted outline-none hover:bg-surface-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {collapsed ? <PanelLeftOpen className="size-4" aria-hidden="true" /> : <PanelLeftClose className="size-4" aria-hidden="true" />}
        </button>
        {!collapsed && (
          <div id="calendar-rail" className="flex min-h-0 flex-1 flex-col">
            <LeftRail date={date} today={today} layer={layer} types={types} hidden={hidden} onToggle={toggle} />
          </div>
        )}
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {unplaced.length > 0 && (view === "day" || view === "week") && (
          <div className="mb-2 flex shrink-0 flex-col gap-0.5 rounded-md border border-border bg-surface-2 px-3 py-1.5 text-sm text-muted">
            <ItemNotes notes={unplaced} className="text-sm opacity-100" />
          </div>
        )}
        {view === "month" ? (
          <MonthGrid items={visible} date={date} today={today} layer={layer} />
        ) : view === "year" ? (
          <YearGrid items={visible} date={date} today={today} layer={layer} />
        ) : view === "day" ? (
          <DayView items={visible} date={date} today={today} sessions={visibleSessions} notes={notes} onRefresh={refresh} />
        ) : (
          <WeekGrid items={visible} date={date} today={today} layer={layer} notes={notes} onRefresh={refresh} />
        )}
      </div>
    </div>
  );
}
