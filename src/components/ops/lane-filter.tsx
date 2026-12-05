import Link from "next/link";

import { PILL_GROUP, PILL_LINK } from "@/components/calendar/layer-toggle";
import type { Lane } from "@/lib/ops/lane";
import { cn } from "@/lib/utils";

type FilterKey = "all" | "work" | "personal";

const OPTIONS: { lane: Lane | null; key: FilterKey; label: string }[] = [
  { lane: null, key: "all", label: "All lanes" },
  { lane: "work", key: "work", label: "Work" },
  { lane: "personal", key: "personal", label: "Personal" },
];

/** Pill links that set ?lane=; `hrefs` gives the link for each choice so every page keeps its own params. */
export function LaneFilter({ lane, hrefs }: { lane: Lane | null; hrefs: Record<FilterKey, string> }) {
  return (
    <div role="group" aria-label="Lane" className={PILL_GROUP}>
      {OPTIONS.map((o) => {
        const active = o.lane === lane;
        return (
          <Link key={o.key} href={hrefs[o.key]} aria-current={active ? "true" : undefined}
            className={cn(PILL_LINK, active && "border-border-strong bg-surface-2 text-foreground")}>
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}

/** hrefs for a page whose only param is ?lane=. */
export const laneHrefs = (path: string): Record<FilterKey, string> => ({ all: path, work: `${path}?lane=work`, personal: `${path}?lane=personal` });
