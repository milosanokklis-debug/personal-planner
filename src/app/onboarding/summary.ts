/** Bookkeeping keys in the profile; not answers, so never shown on the review screen. */
const META_KEYS = new Set(["version", "status", "completedAt"]);

/** Labels for dot paths where the default humanised path reads badly. */
const LABELS: Record<string, string> = {
  "sleep.wake": "Wake time",
  "sleep.bed": "Bedtime",
};

/** Keys tried, in order, to name an item inside an array of objects. */
const NAME_KEYS = ["name", "title", "calendarId"] as const;

export type SummaryLine = { label: string; value: string };

const capitalize = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** "exercise.perWeek" -> "Exercise per week". */
const pathLabel = (path: string): string =>
  capitalize(path.split(".").join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase());

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Text for a scalar answer, or null when there is nothing to show. */
const scalar = (v: unknown): string | null => {
  if (v === "dont_care") return "Don't care";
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

const walk = (path: string, value: unknown, out: SummaryLine[]): void => {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    const names = value.map(itemName).filter((s): s is string => s !== null);
    if (names.length > 0) out.push({ label: LABELS[path] ?? pathLabel(path), value: names.join(", ") });
    return;
  }
  if (isPlainObject(value)) {
    for (const [key, child] of Object.entries(value)) walk(`${path}.${key}`, child, out);
    return;
  }
  const text = scalar(value);
  if (text) out.push({ label: LABELS[path] ?? pathLabel(path), value: text });
};

/** Flattens the saved profile answers into label/value lines for the review screen. */
export function buildSummary(answers: Record<string, unknown>): SummaryLine[] {
  const out: SummaryLine[] = [];
  for (const [key, value] of Object.entries(answers)) {
    if (META_KEYS.has(key)) continue;
    walk(key, value, out);
  }
  return out;
}
