import { colorKeyOf, isSession, sourceColorIndex } from "@/components/calendar/format";
import type { CalItem } from "@/components/calendar/layout";

/**
 * Eight source palettes built from existing tokens (accent, success, danger, text-muted),
 * each a tinted fill over surface-2 with a stronger border; text stays text-foreground.
 */
const PALETTE = [
  "border-[color-mix(in_oklab,var(--accent)_65%,var(--surface-2))] bg-[color-mix(in_oklab,var(--accent)_22%,var(--surface-2))]",
  "border-[color-mix(in_oklab,var(--success)_65%,var(--surface-2))] bg-[color-mix(in_oklab,var(--success)_20%,var(--surface-2))]",
  "border-[color-mix(in_oklab,var(--danger)_65%,var(--surface-2))] bg-[color-mix(in_oklab,var(--danger)_20%,var(--surface-2))]",
  "border-[color-mix(in_oklab,color-mix(in_oklab,var(--accent)_50%,var(--success))_65%,var(--surface-2))] bg-[color-mix(in_oklab,color-mix(in_oklab,var(--accent)_50%,var(--success))_22%,var(--surface-2))]",
  "border-[color-mix(in_oklab,color-mix(in_oklab,var(--accent)_50%,var(--danger))_65%,var(--surface-2))] bg-[color-mix(in_oklab,color-mix(in_oklab,var(--accent)_50%,var(--danger))_22%,var(--surface-2))]",
  "border-[color-mix(in_oklab,color-mix(in_oklab,var(--success)_50%,var(--danger))_65%,var(--surface-2))] bg-[color-mix(in_oklab,color-mix(in_oklab,var(--success)_50%,var(--danger))_22%,var(--surface-2))]",
  "border-[color-mix(in_oklab,var(--text-muted)_55%,var(--surface-2))] bg-[color-mix(in_oklab,var(--text-muted)_16%,var(--surface-2))]",
  "border-[color-mix(in_oklab,color-mix(in_oklab,var(--accent-strong)_70%,var(--success))_65%,var(--surface-2))] bg-[color-mix(in_oklab,color-mix(in_oklab,var(--accent-strong)_70%,var(--success))_22%,var(--surface-2))]",
] as const;

/** Event vs planned-session styling shared by every view. Sessions keep accent + dashed. */
export const itemTone = (item: CalItem): string =>
  isSession(item)
    ? "border-dashed border-accent/60 bg-accent-band text-foreground"
    : `${PALETTE[sourceColorIndex(colorKeyOf(item), PALETTE.length)]} text-foreground`;
