import { randomUUID } from "node:crypto";
import type { Lane, Task, TaskInput, TaskKind, TaskPatch, TaskStatus } from "@ops-hub/client";
import { withHub, type HubResult } from "./hub";
import { LANES, TASK_KINDS } from "./labels";

const STATUSES: TaskStatus[] = ["open", "in_progress", "done", "dropped"];

export type TaskGroup = { kind: TaskKind; tasks: Task[] };

/** Groups in TASK_KINDS order (unknown kinds last); each sorted by due_at, undated last, then title. */
export function groupTasks(tasks: Task[]): TaskGroup[] {
  const order = (k: string) => {
    const i = TASK_KINDS.indexOf(k as TaskKind);
    return i < 0 ? TASK_KINDS.length : i;
  };
  const byKind = new Map<TaskKind, Task[]>();
  for (const t of tasks) byKind.set(t.kind, [...(byKind.get(t.kind) ?? []), t]);
  const due = (t: Task) => (t.due_at ? Date.parse(t.due_at) : Number.POSITIVE_INFINITY);
  return [...byKind.entries()]
    .sort(([a], [b]) => order(a) - order(b) || a.localeCompare(b))
    .map(([kind, list]) => ({ kind, tasks: [...list].sort((a, b) => due(a) - due(b) || a.title.localeCompare(b.title)) }));
}

/** Open and in-progress tasks, both lanes. */
export function loadOpenTasks(): Promise<HubResult<Task[]>> {
  return withHub(async (c) => {
    const [open, doing] = await Promise.all([c.listTasks({ status: "open" }), c.listTasks({ status: "in_progress" })]);
    return [...open, ...doing];
  });
}

/** Open and in-progress tasks of the personal lane (the work-mode Tasks view). */
export function loadPersonalTasks(): Promise<HubResult<Task[]>> {
  return withHub(async (c) => {
    const [open, doing] = await Promise.all([
      c.listTasks({ status: "open", lane: "personal" }),
      c.listTasks({ status: "in_progress", lane: "personal" }),
    ]);
    return [...open, ...doing];
  });
}

export const isFeedHealth = (t: Task) => t.meta?.feed_health === true || t.source_id.startsWith("feed-health:");

const WORK_GROUPS: { title: string; has: (t: Task) => boolean }[] = [
  { title: "Needs attention", has: isFeedHealth },
  { title: "Homework", has: (t) => t.source === "canvas" },
  { title: "Email", has: (t) => t.source === "gmail" },
  { title: "Other", has: () => true },
];

export type WorkTaskGroup = { title: string; tasks: Task[] };

/** The work-mode groups in order, empty ones left out; each sorted important first, then by due_at (undated last), then title. */
export function groupWorkTasks(tasks: Task[]): WorkTaskGroup[] {
  const due = (t: Task) => (t.due_at ? Date.parse(t.due_at) : Number.POSITIVE_INFINITY);
  const lists = WORK_GROUPS.map((g) => ({ title: g.title, tasks: [] as Task[] }));
  for (const t of tasks) lists[WORK_GROUPS.findIndex((g) => g.has(t))].tasks.push(t);
  for (const g of lists) g.tasks.sort((a, b) => Number(b.important) - Number(a.important) || due(a) - due(b) || a.title.localeCompare(b.title));
  return lists.filter((g) => g.tasks.length);
}

type Valid<T> = { ok: true; value: T } | { ok: false; error: string };

const isIso = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v) && !Number.isNaN(Date.parse(v));
const isMinutes = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 100_000;

/** A manual task from the add form. source_id is fresh each time, so every add is a new task. */
export function validateManualTask(b: Record<string, unknown>): Valid<TaskInput> {
  const title = typeof b.title === "string" ? b.title.trim() : "";
  if (!title || title.length > 300) return { ok: false, error: "title is required (at most 300 characters)" };
  if (!TASK_KINDS.includes(b.kind as TaskKind)) return { ok: false, error: `kind must be one of ${TASK_KINDS.join(", ")}` };
  if (!LANES.includes(b.lane as Lane)) return { ok: false, error: "lane must be personal, work or hub" };
  if (b.due_at != null && !isIso(b.due_at)) return { ok: false, error: "due_at must be an ISO 8601 time" };
  if (b.estimate_min != null && !isMinutes(b.estimate_min)) return { ok: false, error: "estimate_min must be a whole number of minutes" };
  if (b.important != null && typeof b.important !== "boolean") return { ok: false, error: "important must be true or false" };
  return {
    ok: true,
    value: {
      source: "manual",
      source_id: randomUUID(),
      lane: b.lane as Lane,
      kind: b.kind as TaskKind,
      title,
      url: null,
      due_at: b.due_at != null ? new Date(b.due_at as string).toISOString() : null,
      estimate_min: (b.estimate_min as number | null | undefined) ?? null,
      status: "open",
      important: (b.important as boolean | undefined) ?? false,
      meta: {},
    },
  };
}

/** Only status and estimate_min, as given; anything else is refused. */
export function validateTaskPatch(b: Record<string, unknown>): Valid<TaskPatch> {
  const keys = Object.keys(b);
  if (!keys.length || keys.some((k) => k !== "status" && k !== "estimate_min")) return { ok: false, error: "send status or estimate_min" };
  const out: TaskPatch = {};
  if ("status" in b) {
    if (!STATUSES.includes(b.status as TaskStatus)) return { ok: false, error: `status must be one of ${STATUSES.join(", ")}` };
    out.status = b.status as TaskStatus;
  }
  if ("estimate_min" in b) {
    if (b.estimate_min !== null && !isMinutes(b.estimate_min)) return { ok: false, error: "estimate_min must be a whole number of minutes" };
    out.estimate_min = b.estimate_min as number | null;
  }
  return { ok: true, value: out };
}
