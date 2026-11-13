/** Keys tried, in order, to name an item inside an array of objects. */
const NAME_KEYS = ["name", "title", "calendarId"] as const;

export type SummaryLine = { label: string; value: string };

const join = (parts: unknown[]) => parts.filter((x) => typeof x === "string" && x).join(", ");

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Text for a scalar answer, or null when there is nothing to show. */
const scalar = (v: unknown): string | null => {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v.trim() === "" ? null : v;
  return null;
};

/** Name of an array item: its name/title/calendarId for objects, the value itself for scalars. */
const itemName = (item: unknown): string | null => {
  if (!isPlainObject(item)) return scalar(item);
  for (const key of NAME_KEYS) {
    const text = scalar(item[key]);
    if (text) return text;
  }
  return null;
};

export type SummaryOptions = { calendarNames?: Record<string, string> };

/** One readable string for an item of a list answer, or null to fall back to its name. */
const detail = (path: string, it: Record<string, unknown>, names: Record<string, string>): string | null => {
  const name = scalar(it.name) ?? scalar(it.title) ?? "";
  const paren = (s: string) => (s ? `${name} (${s})` : name);
  switch (path) {
    case "calendars":
      return `${names[String(it.calendarId)] ?? "Calendar"}: ${scalar(it.purpose) ?? ""}`;
    case "goals":
      return paren(join([String(it.kind ?? "").replace(/_/g, " "), it.deadline ? `by ${it.deadline}` : null, it.estimateHours ? `${it.estimateHours} h` : null]));
  }
  return null;
};

const LABELS: Record<string, string> = { calendars: "Calendars", goals: "Goals" };

/** Flattens the saved calendars and goals answers into label/value lines for the review screen. */
export function buildSummary(answers: Record<string, unknown>, opts: SummaryOptions = {}): SummaryLine[] {
  const out: SummaryLine[] = [];
  for (const path of ["calendars", "goals"]) {
    const value = answers[path];
    if (!Array.isArray(value)) continue;
    const items = value
      .map((it) => (isPlainObject(it) ? detail(path, it, opts.calendarNames ?? {}) : null) ?? itemName(it))
      .filter((s): s is string => s !== null && s.trim() !== "");
    if (items.length > 0) out.push({ label: LABELS[path], value: items.join("; ") });
  }
  return out;
}
