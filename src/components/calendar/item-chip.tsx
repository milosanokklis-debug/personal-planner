import { Check } from "lucide-react";

import { EventChipButton } from "@/components/calendar/event-detail";
import { isDone, isSession } from "@/components/calendar/format";
import { formatTime } from "@/components/calendar/layout";
import type { CalItem } from "@/components/calendar/layout";
import { ItemNotes } from "@/components/calendar/item-notes";
import type { CalNote } from "@/components/calendar/item-notes";
import { isMuted, isTentative, itemTone } from "@/components/calendar/tone";
import { cn } from "@/lib/utils";

/** Non-colour cue for a completed planned session. */
function DoneMark({ item }: { item: CalItem }) {
  if (!isSession(item) || !isDone(item)) return null;
  return <Check role="img" aria-label="Done" className="ml-1 inline size-3 align-[-2px]" />;
}

/**
 * Clickable chip shared by every view; opens the event detail. Title first, then time.
 * `compact` renders a single ellipsised line; otherwise title and time stack (timed grid chips).
 */
export function ItemChip({
  item,
  compact = true,
  notes = [],
  className,
  style,
}: {
  item: CalItem;
  compact?: boolean;
  notes?: CalNote[];
  className?: string;
  style?: React.CSSProperties;
}) {
  const time = item.allDay ? null : formatTime(item.start);
  return (
    <EventChipButton
      item={item}
      compact={compact}
      style={style}
      className={cn(
        "flex min-w-0 overflow-hidden whitespace-nowrap",
        compact ? "items-center gap-1" : "flex-col",
        itemTone(item),
        isTentative(item) && "border-dashed",
        isMuted(item) && "opacity-70",
        className,
      )}
    >
      <span className="min-w-0 truncate font-medium">
        {item.title}
        <DoneMark item={item} />
      </span>
      {time && <span className={cn("min-w-0 truncate", compact && "shrink-[100]")}>{time}</span>}
      <ItemNotes notes={notes} compact={compact} />
    </EventChipButton>
  );
}
