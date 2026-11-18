/** A lecture, lab, seminar or course-coded event: always fixed, whatever triage stored. */
export function isClassLike(e: { title?: string | null; kind?: string | null }): boolean {
  const t = e.title ?? "";
  if (e.kind !== "academic" && /\bwebinars?\b|-class\b/i.test(t)) return false; // "world-class", "AWS 101 webinar"
  return e.kind === "academic" || /\b(class(es)?|lectures?|labs?|seminars?|recitations?)\b/i.test(t) || /\b[A-Z]{2,4} ?\d{3}[A-Z]?\b/.test(t);
}

/** What the planner and calendar treat an event as: "hidden" (cancelled or declined), else the effective class or null if untriaged. Class-like and ask are essential. */
function effectiveClass(e: { title?: string | null; kind?: string | null; raw?: string | null; cls?: string | null }): string | null {
  let r: { status?: string; attendees?: { self?: boolean; responseStatus?: string }[] } = {};
  try { r = JSON.parse(e.raw ?? "{}") ?? {}; } catch { /* unparsable raw: treat as plain */ }
  if (r.status === "cancelled" || Array.isArray(r.attendees) && r.attendees.some((a) => a.self && a.responseStatus === "declined")) return "hidden";
  return e.cls === "ask" || isClassLike(e) ? "essential" : e.cls ?? null;
}

/** The one precedence for planner frame and calendar: hidden, explicit choice (answered triage, wizard pick, triage rule), then class-like, then the classifier. */
export function resolveClass(
  e: { id: string; source?: string | null; answered?: number | null; title?: string | null; kind?: string | null; raw?: string | null; cls?: string | null },
  picks: Map<string, boolean>, rules: Map<string, string>,
): string | null {
  const cls = effectiveClass(e);
  if (cls === "hidden" || e.source === "wizard") return cls;
  if (e.answered && e.cls) return e.cls;
  if (picks.has(e.id)) return picks.get(e.id) ? "essential" : "optional";
  return rules.get(e.id) ?? cls;
}
