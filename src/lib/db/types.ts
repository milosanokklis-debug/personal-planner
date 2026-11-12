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

export interface TodoRow {
  id: string;
  user_id: string;
  session_id: string | null;
  goal_id: string | null;
  title: string;
  done_at: string | null;
  due: string | null;
  carried_from: string | null;
  explainer: string | null;
  link_url: string | null;
  priority: 0 | 1 | 2 | 3 | null;
  created_at: string;
  updated_at: string;
}
