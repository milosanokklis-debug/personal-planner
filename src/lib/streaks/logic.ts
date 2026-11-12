export type StreakResult = {
  current: number;
  best: number;
  milestone: number | null;
  lastDay: string | null;
  frozenDays: string[];
  freezeUsedWeek: string | null;
};

const ET = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });

/** ET calendar day (YYYY-MM-DD) of an ISO timestamp. */
export function etDay(iso: string): string {
  return ET.format(new Date(iso));
}

const DAY = 86400000;
const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);
const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Monday (YYYY-MM-DD) of the week containing day. */
function weekStart(day: string): string {
  const ms = parse(day);
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // Mon=0
  return fmt(ms - dow * DAY);
}

export function computeStreak(days: Set<string>, today: string): StreakResult {
  const counted = [...days].filter((d) => d <= today).sort();
  if (counted.length === 0) {
    return { current: 0, best: 0, milestone: null, lastDay: null, frozenDays: [], freezeUsedWeek: null };
  }
  const usedWeeks = new Set<string>();
  let run = 0;
  let best = 0;
  let frozen: string[] = [];
  let prevBridged = false;
  const end = parse(today);
  for (let t = parse(counted[0]); t <= end; t += DAY) {
    const d = fmt(t);
    if (days.has(d)) {
      run++;
      prevBridged = false;
      best = Math.max(best, run);
    } else if (d !== today) {
      const wk = weekStart(d);
      if (run > 0 && !prevBridged && !usedWeeks.has(wk)) {
        usedWeeks.add(wk);
        frozen.push(d);
        prevBridged = true;
      } else {
        run = 0;
        frozen = [];
        prevBridged = false;
      }
    }
  }
  const milestone = [30, 7, 3].find((m) => run >= m) ?? null;
  return {
    current: run,
    best,
    milestone,
    lastDay: counted[counted.length - 1],
    frozenDays: frozen,
    freezeUsedWeek: frozen.length ? weekStart(frozen[frozen.length - 1]) : null,
  };
}
