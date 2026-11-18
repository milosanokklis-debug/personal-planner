import type { Db } from "@/lib/db";
import { recurId } from "@/lib/triage/actions";
import { normalizeTitle } from "@/lib/triage/store";

type Ev = { id: string; title: string | null; calendar_id: string | null; raw: string | null; source?: string; external_id?: string };
export type Rule = { calendar_id: string | null; match_kind: "series" | "title" | "event"; match_value: string; essential: number };
const RANK = { title: 0, series: 2, event: 4 } as const;

/** The user's wizard picks per event id: true essential, false not essential. Event beats series beats title; a calendar-restricted rule beats an unrestricted one; later beats earlier. */
export function wizardRuleMap(db: Db, userId: string, events: Ev[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  const rules = db.prepare("SELECT calendar_id, match_kind, match_value, essential FROM essential_rules WHERE user_id = ? ORDER BY rowid").all(userId) as Rule[];
  if (!rules.length) return out;
  for (const e of events) {
    const title = normalizeTitle(e.title ?? "");
    const rid = recurId(e.raw);
    let best = -1;
    rules.forEach((r, i) => {
      if (r.calendar_id && r.calendar_id !== e.calendar_id) return;
      const hit = r.match_kind === "event" ? r.match_value === e.id
        : r.match_kind === "title" ? !!title && r.match_value === title
        : rid === r.match_value || (e.source === "ics" && !!e.external_id?.startsWith(`${r.match_value}:`));
      const score = hit ? (RANK[r.match_kind] + (r.calendar_id ? 1 : 0)) * 1000 + i : -1;
      if (score > best) { best = score; out.set(e.id, r.essential === 1); }
    });
  }
  return out;
}
