import { blockTypeOf } from "@/components/calendar/block-type";
import { calHref } from "@/components/calendar/format";
import type { CalItem } from "@/components/calendar/layout";
import { swatchFill } from "@/components/calendar/tone";

export type RailType = { id: string; label: string; fill: string };

/** One entry per block type present, sorted by label; fill matches the item tone (free/sleep get a faint swatch). */
export function railTypes(items: CalItem[]): RailType[] {
  const seen = new Map<string, RailType>();
  for (const i of items) {
    const t = blockTypeOf(i);
    if (seen.has(t.id)) continue;
    seen.set(t.id, { id: t.id, label: t.label, fill: swatchFill(t.id) });
  }
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** Drop items whose block type is hidden. */
export function filterHiddenTypes<T extends CalItem>(items: T[], hidden: ReadonlySet<string>): T[] {
  if (hidden.size === 0) return items;
  return items.filter((i) => !hidden.has(blockTypeOf(i).id));
}

type MiniDay ={ date: string; inMonth: boolean; isToday: boolean; isSelected: boolean; href: string };

const DAY_MS = 86_400_000;

/** 6x7 Monday-first grid for the month containing monthDate. */
export function miniMonthGrid(monthDate: string, selected: string, today: string, layer?: string): MiniDay[][] {
  const first = Date.parse(`${monthDate.slice(0, 7)}-01T00:00:00Z`);
  const offset = (new Date(first).getUTCDay() + 6) % 7;
  const month = monthDate.slice(0, 7);
  const rows: MiniDay[][] = [];
  for (let r = 0; r < 6; r++) {
    const row: MiniDay[] = [];
    for (let c = 0; c < 7; c++) {
      const date = new Date(first + (r * 7 + c - offset) * DAY_MS).toISOString().slice(0, 10);
      row.push({
        date,
        inMonth: date.startsWith(month),
        isToday: date === today,
        isSelected: date === selected,
        href: calHref("day", date, layer),
      });
    }
    rows.push(row);
  }
  return rows;
}
