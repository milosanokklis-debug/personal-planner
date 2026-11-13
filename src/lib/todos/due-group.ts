/** Pure (client-safe) due-day grouping shared by the server view and the client. */
const ET_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

export type DueGroup = { key: string; kind: "due" | "no-due"; title: string };

/** ET day a loose to-do is due: a carried copy uses its date-only due, else due_at's ET day, else due. */
export function dueDayOf(t: { due: string | null; due_at: string | null; carried_from: string | null }): string | null {
  if (!t.carried_from && t.due_at && !Number.isNaN(Date.parse(t.due_at))) return ET_DAY.format(new Date(t.due_at));
  return t.due;
}

/** Group key/kind/"Due Mon D" title for a loose to-do, or "No due date". */
export function dueGroupFor(t: { due: string | null; due_at: string | null; carried_from: string | null }): DueGroup {
  const day = dueDayOf(t);
  if (!day) return { key: "no-due", kind: "no-due", title: "No due date" };
  const [y, m, d] = day.split("-").map(Number);
  const label = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return { key: `due-${day}`, kind: "due", title: `Due ${label}` };
}
