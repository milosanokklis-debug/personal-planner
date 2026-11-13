import type { CalItem } from "@/components/calendar/layout";

export type BlockType = { id: string; label: string };

/** Free and sleep blocks render faint. */
export const isQuiet = (typeId: string): boolean => typeId === "free" || typeId === "sleep";

/** Classify an item into a block type; first match wins. */
export function blockTypeOf(item: CalItem): BlockType {
  const title = item.title ?? "";
  if (item.kind === "session") {
    if (item.category === "free") return { id: "free", label: "Free" };
    if (item.category === "routine") {
      if (/\b(sleep|nap)\b/i.test(title)) return { id: "sleep", label: "Sleep" };
      if (/\b(meal|breakfast|lunch|dinner|eat)\b/i.test(title)) return { id: "meal", label: "Meal" };
      if (/\b(workout|exercise|gym|run)\b/i.test(title)) return { id: "exercise", label: "Exercise" };
      return { id: "routine", label: "Routine" };
    }
    if (item.category === "task") return { id: "homework", label: "Homework" };
    if (item.category === "soft") return { id: "soft", label: "Soft commitment" };
    if (item.category === "project") return { id: "project", label: "Project" };
    return { id: "session", label: "Session" };
  }
  if (/\b(class|lecture|lab|course|seminar|exam)\b/i.test(title)) return { id: "class", label: "Class" };
  if (!/\b(job|work|shift|internship)(s|\d+)?\b/i.test(title)) return { id: "event", label: "Event" };
  return { id: `ob:${title.trim().toLowerCase()}`, label: title };
}
export { typeTone } from "@/components/calendar/tone";
