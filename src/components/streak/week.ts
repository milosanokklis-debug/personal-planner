/** Monday (YYYY-MM-DD) of the Monday-start week containing `day`. */
export function mondayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

/** True when the streak's freeze was applied in the week containing `today`. */
export function freezeUsedThisWeek(freezeUsedWeek: string | null, today: string): boolean {
  return !!freezeUsedWeek && freezeUsedWeek === mondayOf(today);
}
