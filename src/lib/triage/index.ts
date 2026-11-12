import type { Db } from "@/lib/db";
import type { Extraction } from "@/lib/agent/extractor";

export type EventRow = {
  id: string; title: string | null; start: string; end: string; location: string | null;
  calendar_id: string | null; kind: string; source: string; raw: string | null; description: string | null;
};
export type ExtractorContext = {
  events: EventRow[]; emails: Record<string, unknown>[]; assignments: EventRow[];
  profile: Record<string, unknown>; priorities: unknown[]; rules: unknown[]; memories: unknown[];
  periods: unknown[]; ratios: Record<string, number>;
};

/** Events new or materially changed since the last triage (D4), capped at maxEvents. */
export function selectForExtraction(_db: Db, _userId: string, _opts: { maxEvents?: number } = {}): EventRow[] {
  return [];
}
/** Applies triage rules first: writes event_triage for matches, returns the rest for the LLM. */
export function applyRules(_db: Db, _userId: string, events: EventRow[]): { matched: EventRow[]; remaining: EventRow[] } {
  return { matched: [], remaining: events };
}
/** Writes event_triage and questions from extractor output (D5). */
export function applyExtraction(_db: Db, _userId: string, _output: Extraction, _events: EventRow[]): void {}
/** Rule-based classification when the extractor failed (D6). */
export function fallbackClassify(_db: Db, _userId: string, _events: EventRow[]): void {}
export function buildExtractorContext(_db: Db, _userId: string, _now: string): ExtractorContext {
  return { events: [], emails: [], assignments: [], profile: {}, priorities: [], rules: [], memories: [], periods: [], ratios: {} };
}
