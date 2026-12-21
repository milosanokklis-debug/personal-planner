/** The owner's project labels (hub v3.87) and the Projects view's label filter. Client-safe. */
export const LABEL_PRESETS = ["ongoing", "paused", "done", "archived"] as const;
export const LABEL_RE = /^[a-z0-9][a-z0-9 -]{0,23}$/;
/** The filter's "No label" entry; never a label (a label has at least one character). */
export const NO_LABEL = "";
export const PROJECT_LABELS_COOKIE = "wm-project-labels";

/** The labels hidden, "" for no label; null is the default: archived hidden. A label first used later is shown. */
export type LabelFilter = string[] | null;
const hidden = (filter: LabelFilter) => filter ?? ["archived"];

/** The cookie's JSON array, or null (the default) when it is missing or malformed. */
export function parseLabelFilter(raw: string | undefined): LabelFilter {
  if (raw === undefined) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) && v.every((l) => l === NO_LABEL || (typeof l === "string" && LABEL_RE.test(l))) ? v : null;
  } catch {
    return null;
  }
}

export const labelShown = (label: string | null | undefined, filter: LabelFilter) => !hidden(filter).includes(label ?? NO_LABEL);

/** The filter's choices: the presets, the custom labels in the list (a to z), then no label. */
export function labelOptions(labels: (string | null | undefined)[]): string[] {
  const custom = [...new Set(labels.filter((l): l is string => !!l && !(LABEL_PRESETS as readonly string[]).includes(l)))].sort();
  return [...LABEL_PRESETS, ...custom, NO_LABEL];
}

/** The ticked choices: every option the filter does not hide. */
export const selectedLabels = (filter: LabelFilter, options: string[]) => options.filter((o) => labelShown(o, filter));

/** The filter after ticking (on) or unticking a label. */
export const toggleLabel = (filter: LabelFilter, label: string, on: boolean) =>
  on ? hidden(filter).filter((l) => l !== label) : [...hidden(filter), label];

/** Remembers the filter in the browser for the server's next render. */
export function saveLabelFilter(hiddenLabels: string[]) {
  document.cookie = `${PROJECT_LABELS_COOKIE}=${encodeURIComponent(JSON.stringify(hiddenLabels))}; path=/; max-age=31536000; samesite=lax`;
}
