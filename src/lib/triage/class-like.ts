/** A lecture, lab, seminar or course-coded event: always fixed, whatever triage stored. */
export function isClassLike(e: { title?: string | null; kind?: string | null }): boolean {
  const t = e.title ?? "";
  if (e.kind !== "academic" && /\bwebinars?\b|-class\b/i.test(t)) return false; // "world-class", "AWS 101 webinar"
  return e.kind === "academic" || /\b(class(es)?|lectures?|labs?|seminars?|recitations?)\b/i.test(t) || /\b[A-Z]{2,4} ?\d{3}[A-Z]?\b/.test(t);
}

/** What the planner and calendar treat an event as: "hidden" (cancelled or declined), else the effective class or null if untriaged. Class-like and ask are essential. */
export function effectiveClass(e: { title?: string | null; kind?: string | null; raw?: string | null; cls?: string | null }): string | null {
  let r: { status?: string; attendees?: { self?: boolean; responseStatus?: string }[] } = {};
  try { r = JSON.parse(e.raw ?? "{}") ?? {}; } catch { /* unparsable raw: treat as plain */ }
  if (r.status === "cancelled" || Array.isArray(r.attendees) && r.attendees.some((a) => a.self && a.responseStatus === "declined")) return "hidden";
  return e.cls === "ask" || isClassLike(e) ? "essential" : e.cls ?? null;
}
