import type { SlottedItem } from "@/components/calendar/format";
import { blockTypeOf, isQuiet } from "@/components/calendar/block-type";
import { isSession, sourceColorIndex } from "@/components/calendar/format";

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

const EVENT_TONE = {
  fill: "#3b4256",
  text: "#f4f7fb",
  className: "border-[#5b6682] bg-[#3b4256] text-[#f4f7fb]",
};

const FIXED_SLOT: Record<string, number> = { homework: 0, class: 1, meal: 2, project: 4, exercise: 5, soft: 6, routine: 7 };
const QUIET = {
  fill: "transparent",
  text: "#6b7280",
  className: "border border-dashed border-[#9ca3af] bg-transparent text-[#6b7280]",
};

/** Solid swatch colour for a block type; quiet types get a faint grey. */
export const swatchFill = (typeId: string): string => (isQuiet(typeId) ? "#cbd0d8" : typeTone(typeId).fill);

/** Tone for a block type id: fill, text and class string. */
export const typeTone = (typeId: string): { fill: string; text: string; className: string } => {
  if (isQuiet(typeId)) return QUIET;
  if (typeId === "event") return EVENT_TONE;
  const slot = FIXED_SLOT[typeId] ?? sourceColorIndex(typeId, CAL_PALETTE.length);
  return CAL_PALETTE[slot];
};

/** Event vs planned-session styling shared by every view. */
export const itemTone = (item: SlottedItem): string => {
  const type = blockTypeOf(item);
  if (type.id === "session") return "border-l-4 border-accent border-l-[#6f5ce6] bg-[#ddd6ff] text-[#1b1540]";
  const t = typeTone(type.id).className;
  return isSession(item) && !isQuiet(type.id) ? `border-l-4 border-accent ${t}` : t;
};

type Triage = { triageClass?: string; kept?: boolean };

/** Ask items are tentative (dashed); noise and unkept optional items are muted. */
export const isTentative = (item: Triage): boolean => item.triageClass === "ask";
export const isMuted = (item: Triage): boolean =>
  item.triageClass === "noise" || (item.triageClass === "optional" && !item.kept);
