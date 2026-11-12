import type { SlottedItem } from "@/components/calendar/format";
import { colorKeyOf, isSession, sourceColorIndex } from "@/components/calendar/format";

/** Eight muted, solid dark fills with light text (contrast >= 4.5). Class strings are literal so Tailwind sees them. */
export const CAL_PALETTE = [
  { fill: "#0b5d86", text: "#f4f7fb", className: "border-[#2f8fbf] bg-[#0b5d86] text-[#f4f7fb]" },
  { fill: "#0f6b4a", text: "#f4f7fb", className: "border-[#34a279] bg-[#0f6b4a] text-[#f4f7fb]" },
  { fill: "#82540a", text: "#f4f7fb", className: "border-[#c08a2e] bg-[#82540a] text-[#f4f7fb]" },
  { fill: "#9b2c4a", text: "#f4f7fb", className: "border-[#d0587a] bg-[#9b2c4a] text-[#f4f7fb]" },
  { fill: "#5b46b8", text: "#f4f7fb", className: "border-[#8f7de0] bg-[#5b46b8] text-[#f4f7fb]" },
  { fill: "#0e6b6b", text: "#f4f7fb", className: "border-[#33a0a0] bg-[#0e6b6b] text-[#f4f7fb]" },
  { fill: "#964510", text: "#f4f7fb", className: "border-[#cf7a3a] bg-[#964510] text-[#f4f7fb]" },
  { fill: "#4b6a12", text: "#f4f7fb", className: "border-[#86a83a] bg-[#4b6a12] text-[#f4f7fb]" },
] as const;

/** Planned sessions: solid light-lavender fill, dark text, 4px strong-accent left stripe (distinct from the dark calendar fills). */
export const SESSION_TONE = { fill: "#ddd6ff", text: "#1b1540" } as const;

/** Event vs planned-session styling shared by every view. */
export const itemTone = (item: SlottedItem): string =>
  isSession(item)
    ? "border-l-4 border-accent border-l-[#6f5ce6] bg-[#ddd6ff] text-[#1b1540]"
    : CAL_PALETTE[(item.colorSlot ?? sourceColorIndex(colorKeyOf(item), CAL_PALETTE.length)) % CAL_PALETTE.length].className;

type Triage = { triageClass?: string; kept?: boolean };

/** Ask items are tentative (dashed); noise and unkept optional items are muted. */
export const isTentative = (item: Triage): boolean => item.triageClass === "ask";
export const isMuted = (item: Triage): boolean =>
  item.triageClass === "noise" || (item.triageClass === "optional" && !item.kept);
