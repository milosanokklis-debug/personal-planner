import type { TodayGroup, TodayView, TodoRow } from "@/lib/todos";

export type TodoGroup = {
  key: string;
  kind: "session" | "carried" | "unscheduled";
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

const KIND_ORDER = { session: 0, carried: 1, unscheduled: 2 } as const;

/** Sessions (in view order), then Carried over, then Unscheduled; empty groups omitted. */
export function buildGroups(view: TodayView): TodoGroup[] {
  const mapped = view.groups.map((g: TodayGroup, i): TodoGroup & { i: number } => ({
    i,
    key: g.key,
    kind: g.session ? "session" : g.key === "carried" ? "carried" : "unscheduled",
    title: g.title,
    timeRange: g.session ? formatTimeRange(g.session.start, g.session.end) : null,
    todos: g.todos,
  }));
  return mapped
    .filter((g) => g.kind === "session" || g.todos.length > 0)
    .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.i - b.i)
    .map((g) => {
      const { i, ...rest } = g;
      void i;
      return rest;
    });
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
