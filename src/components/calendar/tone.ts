import type { SlottedItem } from "@/components/calendar/format";
import { colorKeyOf, isSession, sourceColorIndex } from "@/components/calendar/format";

/** Eight clearly different hues: tinted fill plus a coloured border; text stays text-foreground. */
const PALETTE = [
  "border-sky-400 bg-sky-500/20",
  "border-emerald-400 bg-emerald-500/20",
  "border-amber-400 bg-amber-500/20",
  "border-rose-400 bg-rose-500/20",
  "border-violet-400 bg-violet-500/20",
  "border-teal-400 bg-teal-500/20",
  "border-orange-400 bg-orange-500/20",
  "border-lime-400 bg-lime-500/20",
] as const;

/** Event vs planned-session styling shared by every view. Sessions keep accent + dashed. */
export const itemTone = (item: SlottedItem): string =>
  isSession(item)
    ? "border-dashed border-accent/60 bg-accent-band text-foreground"
    : `${PALETTE[(item.colorSlot ?? sourceColorIndex(colorKeyOf(item), PALETTE.length)) % PALETTE.length]} text-foreground`;
