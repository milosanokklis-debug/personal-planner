"use client";

import { MiniMonth } from "@/components/calendar/mini-month";
import { SESSIONS_ID } from "@/components/calendar/rail-filter";
import type { RailCalendar } from "@/components/calendar/rail-filter";
import { SESSION_TONE } from "@/components/calendar/tone";

type LeftRailProps = {
  date: string;
  today: string;
  layer?: string;
  calendars: RailCalendar[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
};

export function LeftRail({ date, today, layer, calendars, hidden, onToggle }: LeftRailProps) {
  const rows: RailCalendar[] = [
    ...calendars,
    { id: SESSIONS_ID, name: "Planned sessions", fill: SESSION_TONE.fill },
  ];

  return (
    <div className="flex min-h-0 w-60 shrink-0 flex-col gap-4 overflow-y-auto pr-1">
      <MiniMonth date={date} today={today} layer={layer} />
      <section aria-labelledby="rail-calendars" className="flex flex-col gap-1">
        <h2 id="rail-calendars" className="px-1 text-sm font-semibold text-muted">
          Calendars
        </h2>
        <ul className="flex flex-col">
          {rows.map((c) => {
            const id = `rail-cal-${c.id}`;
            return (
              <li key={c.id}>
                <label
                  htmlFor={id}
                  className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-1 text-md hover:bg-surface-2 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/60"
                >
                  <input
                    id={id}
                    type="checkbox"
                    checked={!hidden.has(c.id)}
                    onChange={() => onToggle(c.id)}
                    className="size-4 shrink-0 accent-accent"
                  />
                  <span aria-hidden="true" className="size-3 shrink-0 rounded-sm" style={{ backgroundColor: c.fill }} />
                  <span className="min-w-0 truncate">{c.name}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
