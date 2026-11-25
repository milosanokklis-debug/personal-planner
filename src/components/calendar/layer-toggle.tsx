import Link from "next/link";

import { calHref } from "@/components/calendar/format";
import { cn } from "@/lib/utils";

export type CalLayer = "plan" | "all";

/** Shared pill group and pill link styles (layer toggle and view tabs). */
export const PILL_GROUP = "inline-flex w-fit shrink-0 items-center gap-1 rounded-pill border border-border bg-surface p-1";
export const PILL_LINK =
  "inline-flex min-h-8 items-center justify-center rounded-pill border border-transparent px-3 py-1 text-md font-medium whitespace-nowrap text-muted transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 pointer-coarse:min-h-11";

const OPTIONS: { layer: CalLayer; label: string }[] = [
  { layer: "plan", label: "My plan" },
  { layer: "all", label: "All events" },
];

/** Switches between the triaged plan and every event; keeps view and date, "My plan" drops ?layer. */
export function LayerToggle({ layer, view, date, lane }: { layer: CalLayer; view: string; date: string; lane?: string | null }) {
  return (
    <div
      role="group"
      aria-label="Calendar layer"
      className={PILL_GROUP}
    >
      {OPTIONS.map((o) => {
        const active = o.layer === layer;
        return (
          <Link
            key={o.layer}
            href={calHref(view, date, o.layer, lane)}
            aria-current={active ? "true" : undefined}
            className={cn(
              PILL_LINK,
              active && "border-border-strong bg-surface-2 text-foreground",
            )}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}
