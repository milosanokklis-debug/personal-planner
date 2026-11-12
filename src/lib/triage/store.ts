import { createHash, randomUUID } from "node:crypto";
import type { Db } from "@/lib/db";

export type TriageClass = "essential" | "optional" | "noise" | "ask";
export type HashInput = {
  title?: string | null; start: string; end: string; location?: string | null;
  status?: string | null; calendarId?: string | null; organizerResponse?: string | null;
};
export type TriageRow = {
  user_id: string; event_id: string; class: TriageClass; reason: string | null; confidence: number | null;
  content_hash: string; answered: number; kept: number; updated_at: string;
};
export type TriageInput = { eventId: string; class: TriageClass; reason?: string; confidence?: number; contentHash: string };
export type RuleInput = { calendarId?: string | null; titleNorm?: string | null; sender?: string | null; class: TriageClass; origin: "answer" | "user" };
export type TriageRule = RuleInput & { id: string; user_id: string };

export function contentHash(e: HashInput): string {
  const v = [e.title, e.start, e.end, e.location, e.status, e.calendarId, e.organizerResponse].map((x) => x ?? null);
  return createHash("sha1").update(JSON.stringify(v)).digest("hex");
}
export function normalizeTitle(s: string): string {
  return s.trim().replace(/\s+/g, " ").toLowerCase();
}
export function upsertTriage(db: Db, userId: string, t: TriageInput): void {
  db.prepare(
    `INSERT INTO event_triage(user_id,event_id,class,reason,confidence,content_hash)
     VALUES(?,?,?,?,?,?)
     ON CONFLICT(user_id,event_id) DO UPDATE SET
       class=excluded.class, reason=excluded.reason, confidence=excluded.confidence,
       answered=0, content_hash=excluded.content_hash, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
     WHERE event_triage.content_hash != excluded.content_hash OR event_triage.answered = 0`,
  ).run(userId, t.eventId, t.class, t.reason ?? null, t.confidence ?? null, t.contentHash);
}
export function getTriage(db: Db, userId: string, eventId: string): TriageRow | undefined {
  return db.prepare("SELECT * FROM event_triage WHERE user_id=? AND event_id=?").get(userId, eventId) as TriageRow | undefined;
}
export function markAnswered(db: Db, userId: string, eventId: string, cls: TriageClass): void {
  db.prepare(
    "UPDATE event_triage SET class=?, answered=1, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE user_id=? AND event_id=?",
  ).run(cls, userId, eventId);
}
export function addRule(db: Db, userId: string, r: RuleInput): string | undefined {
  const id = randomUUID();
  db.prepare("INSERT INTO triage_rules(id,user_id,calendar_id,title_norm,sender,class,origin) VALUES(?,?,?,?,?,?,?)")
    .run(id, userId, r.calendarId ?? null, r.titleNorm ?? null, r.sender ?? null, r.class, r.origin);
  return id;
}
export function listRules(db: Db, userId: string): TriageRule[] {
  const rows = db.prepare("SELECT * FROM triage_rules WHERE user_id=? ORDER BY rowid").all(userId) as
    { id: string; user_id: string; calendar_id: string | null; title_norm: string | null; sender: string | null; class: TriageClass; origin: "answer" | "user" }[];
  return rows.map((r) => ({ id: r.id, user_id: r.user_id, calendarId: r.calendar_id, titleNorm: r.title_norm, sender: r.sender, class: r.class, origin: r.origin }));
}
