import { Check } from "lucide-react";

import { isDone, isSession } from "@/components/calendar/format";
import { formatTime } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { cn } from "@/lib/utils";

/** Event vs planned-session styling shared by every view. */
export const itemTone = (item: CalItem) =>
  isSession(item)
    ? "border-accent/50 bg-accent-band text-foreground"
    : "border-border-strong bg-surface-2 text-foreground";

/** Non-colour cue for a completed planned session. */
export function DoneMark({ item }: { item: CalItem }) {
  if (!isSession(item) || !isDone(item)) return null;
  return <Check role="img" aria-label="Done" className="ml-1 inline size-3 align-[-2px]" />;
}

export function ItemChip({ item }: { item: CalItem }) {
  return (
    <span
      title={item.title}
      className={cn(
        "block truncate rounded-sm border px-1.5 py-0.5 text-2xs",
        itemTone(item),
        isSession(item) && "border-dashed",
      )}
    >
      {!item.allDay && <span className="mr-1 text-muted">{formatTime(item.start)}</span>}
      {item.title}
      <DoneMark item={item} />
    </span>
  );
}
