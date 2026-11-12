const TZ = "America/New_York";

/** "Nov 12, 2:05 PM ET" or "Never". Naive SQLite timestamps are treated as UTC. */
export function formatLastSync(v: string | null): string {
  if (!v) return "Never";
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v.replace(" ", "T")}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Never";
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
  }).format(d);
  return `${s} ET`;
}

/** Stored period dates are UTC midnights; show as a calendar date. `addDays` shifts first (end is stored exclusive). */
export function formatDay(v: string, addDays = 0): string {
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  d.setUTCDate(d.getUTCDate() + addDays);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(d);
}
