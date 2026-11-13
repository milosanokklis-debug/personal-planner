import { dueGroupFor } from "@/lib/todos/due-group";
import type { TodayGroup, TodayView, TodoRow } from "@/lib/todos";

export type TodoGroup = {
  key: string;
  kind: "session" | "due" | "no-due";
  title: string;
  timeRange: string | null;
  todos: TodoRow[];
};

const ET_TIME = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  minute: "2-digit",
});

/** "9:00 AM - 10:00 AM" in ET. */
export function formatTimeRange(start: string, end: string): string {
  return `${ET_TIME.format(new Date(start))} - ${ET_TIME.format(new Date(end))}`;
}

const KIND_ORDER = { session: 0, due: 1, "no-due": 2 } as const;

/** Group key/kind/title for a loose to-do: its due date group, else "No due date". */
export function looseGroupFor(t: Pick<TodoRow, "due" | "due_at" | "carried_from">): Pick<TodoGroup, "key" | "kind" | "title"> {
  return dueGroupFor(t);
}

/** Stable order: sessions, then due groups ascending, then No due date. */
export function orderGroups(groups: TodoGroup[]): TodoGroup[] {
  return groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => KIND_ORDER[a.g.kind] - KIND_ORDER[b.g.kind] || (a.g.kind === "due" ? a.g.key.localeCompare(b.g.key) : a.i - b.i))
    .map((x) => x.g);
}

/** Sessions (in view order), then due-date groups ascending, then No due date; empty non-session groups omitted. */
export function buildGroups(view: TodayView): TodoGroup[] {
  return view.groups
    .map((g: TodayGroup): TodoGroup => ({
      key: g.key,
      kind: g.session ? "session" : g.key === "no-due" ? "no-due" : "due",
      title: g.title,
      timeRange: g.session ? formatTimeRange(g.session.start, g.session.end) : null,
      todos: g.todos,
    }))
    .filter((g) => g.kind === "session" || g.todos.length > 0);
}

export function isPriorityTodo(t: Pick<TodoRow, "priority" | "explainer" | "link_url">): boolean {
  return (t.priority ?? 0) >= 2 || !!t.explainer || !!t.link_url;
}

export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.username || u.password) return null;
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function applyOptimisticDone(groups: TodoGroup[], id: string, done: boolean, now = new Date()): TodoGroup[] {
  return groups.map((g) => ({
    ...g,
    todos: g.todos.map((t) => (t.id === id ? { ...t, done_at: done ? now.toISOString() : null } : t)),
  }));
}

export const doneCount = (groups: TodoGroup[]): number =>
  groups.reduce((n, g) => n + g.todos.filter((t) => t.done_at).length, 0);

export const remainingCount = (groups: TodoGroup[]): number =>
  groups.reduce((n, g) => n + g.todos.filter((t) => !t.done_at).length, 0);
