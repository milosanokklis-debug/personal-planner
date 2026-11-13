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

/** Ten solid dark fills reserved for obligation (job/work/shift) titles; none repeat CAL_PALETTE or the event tone. */
export const OB_PALETTE = [
  { fill: "#1f4e8c", text: "#f4f7fb", className: "border-[#4f86d0] bg-[#1f4e8c] text-[#f4f7fb]" },
  { fill: "#2a6b2a", text: "#f4f7fb", className: "border-[#5fae5f] bg-[#2a6b2a] text-[#f4f7fb]" },
  { fill: "#7a3b8f", text: "#f4f7fb", className: "border-[#b377c8] bg-[#7a3b8f] text-[#f4f7fb]" },
  { fill: "#8a3a2a", text: "#f4f7fb", className: "border-[#cc7a66] bg-[#8a3a2a] text-[#f4f7fb]" },
  { fill: "#2d5f6e", text: "#f4f7fb", className: "border-[#68a5b8] bg-[#2d5f6e] text-[#f4f7fb]" },
  { fill: "#6b5a12", text: "#f4f7fb", className: "border-[#b5a244] bg-[#6b5a12] text-[#f4f7fb]" },
  { fill: "#a0334f", text: "#f4f7fb", className: "border-[#e07a96] bg-[#a0334f] text-[#f4f7fb]" },
  { fill: "#3d4f9e", text: "#f4f7fb", className: "border-[#7d8fe0] bg-[#3d4f9e] text-[#f4f7fb]" },
  { fill: "#5a4a3a", text: "#f4f7fb", className: "border-[#a89478] bg-[#5a4a3a] text-[#f4f7fb]" },
  { fill: "#1d6458", text: "#f4f7fb", className: "border-[#4fb0a0] bg-[#1d6458] text-[#f4f7fb]" },
] as const;

/** Stable obligation slot: title hash plus a trailing-number offset so "Job1"/"Job2"/"Job 1"/"Job 2" differ. */
const obSlot = (typeId: string): number => {
  const n = /(\d+)$/.exec(typeId);
  return (sourceColorIndex(typeId, OB_PALETTE.length) + 2 * (n ? Number(n[1]) : 0)) % OB_PALETTE.length;
};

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
  if (typeId.startsWith("ob:") && !(typeId in FIXED_SLOT)) return OB_PALETTE[obSlot(typeId)];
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
