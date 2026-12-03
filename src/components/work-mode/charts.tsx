export type Tone = "green" | "amber" | "red" | "blue" | "lane" | "plain";
export type BarPart = { key: string; label: string; count: number; tone: Tone };

export function Sparkline(_: { label: string; values: (number | null)[] }) {
  return null;
}

export function StackedBar(_: { label: string; parts: BarPart[] }) {
  return null;
}
