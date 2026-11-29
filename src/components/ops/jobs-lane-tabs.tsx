import Link from "next/link";

import { PILL_LINK } from "@/components/calendar/layer-toggle";
import { LANE_ACCENT, type Lane } from "@/lib/ops/lane";
import { cn } from "@/lib/utils";

const TABS: { lane: Lane; label: string }[] = [
  { lane: "personal", label: "Personal" },
  { lane: "work", label: "Work" },
];

/** /ops/jobs: Personal and Work tabs (no "All"), the active one in its lane's accent. */
export function JobsLaneTabs({ lane }: { lane: Lane }) {
  return (
    <nav aria-label="Lane" className="flex gap-2">
      {TABS.map((t) => {
        const active = t.lane === lane;
        return (
          <Link key={t.lane} href={`/ops/jobs?lane=${t.lane}`} aria-current={active ? "page" : undefined}
            className={cn(PILL_LINK, "px-4 font-semibold", active && LANE_ACCENT[t.lane].tab)}>
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
