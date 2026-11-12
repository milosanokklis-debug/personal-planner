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

export function contentHash(_e: HashInput): string { return ""; }
export function normalizeTitle(_s: string): string { return ""; }
export function upsertTriage(_db: Db, _userId: string, _t: TriageInput): void {}
export function getTriage(_db: Db, _userId: string, _eventId: string): TriageRow | undefined { return undefined; }
export function markAnswered(_db: Db, _userId: string, _eventId: string, _cls: TriageClass): void {}
export function addRule(_db: Db, _userId: string, _r: RuleInput): string | undefined { return undefined; }
export function listRules(_db: Db, _userId: string): TriageRule[] { return []; }
