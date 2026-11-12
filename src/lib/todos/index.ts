import type { openDb } from "@/lib/db";

type Db = ReturnType<typeof openDb>;

export type TodoRow = {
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
  priority: number | null;
};
export type TodayGroup = {
  key: string;
  title: string;
  session: { id: string; title: string; start: string; end: string } | null;
  todos: TodoRow[];
};
export type TodayView = { today: string; groups: TodayGroup[] };

// Stub (red phase): real implementation lands in the green phase.
export function getTodayView(_db: Db, _userId: string, _now: Date): TodayView {
  return { today: "", groups: [] };
}

export function carryOver(_db: Db, _userId: string, _today: string): number {
  return -1;
}
