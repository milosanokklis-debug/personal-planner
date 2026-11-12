export interface EventRow {
  id: string;
  user_id: string;
  source: string;
  external_id: string;
  calendar_id?: string | null;
  title?: string | null;
  start: string;
  end: string;
  all_day?: number;
  location?: string | null;
  description?: string | null;
  raw?: string | null;
  created_at: string;
  updated_at: string;
}

export type EventInput = Omit<EventRow, "created_at" | "updated_at"> &
  Partial<Pick<EventRow, "created_at" | "updated_at">>;

export interface EventTriageRow {
  user_id: string; event_id: string; class: "essential" | "optional" | "noise" | "ask";
  reason: string | null; confidence: number | null; content_hash: string;
  answered: number; kept: number; updated_at: string;
}
export interface QuestionRow {
  id: string; user_id: string; kind: string; ref_type: string; ref_id: string; prompt: string;
  options: string | null; status: "open" | "answered" | "dismissed"; answer: string | null;
  answer_text: string | null; affected_dates: string | null; created_at: string; answered_at: string | null;
}
export interface TriageRuleRow {
  id: string; user_id: string; calendar_id: string | null; title_norm: string | null; sender: string | null;
  class: "essential" | "optional" | "noise" | "ask"; origin: "answer" | "user"; created_at: string;
}
export interface UserProfileRow { user_id: string; data: string; updated_at: string }
export interface PriorityRow {
  id: string; user_id: string; name: string; area: string; weight: number; rank: number; notes: string | null;
}
export interface TaskLogRow {
  id: string; user_id: string; todo_id: string | null; kind: string;
  estimate_min: number | null; actual_min: number | null; created_at: string;
}
