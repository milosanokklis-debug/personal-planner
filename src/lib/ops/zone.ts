/** The zone every Work Mode time is shown in, until the user picks another on its Settings page. */
export const DEFAULT_ZONE = "America/New_York";

/** The hub runs its schedules in its own zone, whatever zone the user reads in; its times carry this label. */
export const HUB_ZONE = "America/New_York";
export const HUB_ZONE_LABEL = "ET";

const ZONES = new Set([...Intl.supportedValuesOf("timeZone"), "UTC"]);

/** Every zone a user can pick, by name. */
export const zoneList = () => [...ZONES].sort();

export const isZone = (v: unknown): v is string => typeof v === "string" && ZONES.has(v);

const STYLE = {
  /** "Dec 4" */
  day: { month: "short", day: "numeric" },
  /** "2:55 PM" */
  time: { hour: "numeric", minute: "2-digit" },
  /** "Dec 4, 2:55 PM" */
  short: { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  /** "Fri 2:55 PM" */
  week: { weekday: "short", hour: "numeric", minute: "2-digit" },
  /** "Fri, Dec 4, 2:55 PM" */
  long: { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  /** "Dec 4, 2026, 2:55:00 PM EST" */
  full: { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;
export type TimeStyle = keyof typeof STYLE;

const formats = new Map<string, Intl.DateTimeFormat>();
function format(zone: string, style: TimeStyle | "name"): Intl.DateTimeFormat {
  const key = `${zone} ${style}`;
  const known = formats.get(key);
  if (known) return known;
  const f = new Intl.DateTimeFormat("en-US", { timeZone: zone, ...(style === "name" ? { timeZoneName: "short" } : STYLE[style]) });
  formats.set(key, f);
  return f;
}

/** The zone's short name on that date: "EST", "EDT", "GMT+9". */
export const zoneName = (zone: string, at: number) => format(zone, "name").formatToParts(at).find((p) => p.type === "timeZoneName")!.value;

/** An instant as text in `zone`; `named` adds the zone's short name. An unreadable instant is "Invalid Date", as in Date itself. */
export function formatIn(zone: string, at: string | number, style: TimeStyle, named = false): string {
  const ms = new Date(at).getTime();
  if (Number.isNaN(ms)) return "Invalid Date";
  // Newer ICU puts U+202F before AM/PM, so a server and a browser would print different text: https://github.com/nodejs/node/issues/46123
  const text = format(zone, style).format(ms).replace(/\u202f/g, " ");
  return named ? `${text} ${zoneName(zone, ms)}` : text;
}
