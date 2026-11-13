"use client";

import { MiniMonth } from "@/components/calendar/mini-month";
import type { RailType } from "@/components/calendar/rail-filter";

type LeftRailProps = {
  date: string;
  today: string;
  layer?: string;
  types: RailType[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
};

export function LeftRail({ date, today, layer, types, hidden, onToggle }: LeftRailProps) {
  return (
    <div className="flex min-h-0 w-60 shrink-0 flex-col gap-4 overflow-y-auto pr-1">
      <MiniMonth date={date} today={today} layer={layer} />
      <section aria-labelledby="rail-types" className="flex flex-col gap-1">
        <h2 id="rail-types" className="px-1 text-sm font-semibold text-muted">
          Block types
        </h2>
        <ul className="flex flex-col">
          {types.map((c) => {
            const id = `rail-type-${c.id}`;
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
                  <span className="min-w-0 truncate">{c.label}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
