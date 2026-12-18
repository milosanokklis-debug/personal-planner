import type { AdminHealth, Task } from "@ops-hub/client";
import { isFeedHealth } from "./tasks";

export const CANVAS_OVERDUE_H = 26;
export const EMAIL_OVERDUE_H = 8;
const ERROR_MAX = 300;

export type FeedStatus = "ok" | "failing" | "overdue" | "no_data";
export type CardTone = "red" | "green" | "muted";
export type FeedTask = { errorClass: string | null; error: string; nextStep: string | null };
export type FeedHealthRow = { label: string; status: FeedStatus; lastOk: string | null; task: FeedTask | null };
export type FeedHealthCard = { rows: FeedHealthRow[]; tone: CardTone };

type Feed = AdminHealth["feeds"][number];

const text = (v: unknown) => (typeof v === "string" && v ? v : null);

const toFeedTask = (t: Task): FeedTask => ({
  errorClass: text(t.meta.error_class),
  error: (text(t.meta.error) ?? t.title).slice(0, ERROR_MAX),
  nextStep: text(t.meta.next_step),
});

function row(label: string, feeds: Feed[], task: Task | undefined, overdueH: number, now: number): FeedHealthRow {
  const lastOk = feeds.map((f) => f.last_success_at).filter((v): v is string => !!v).sort().at(-1) ?? null;
  const status: FeedStatus = task
    ? "failing"
    : !feeds.length
      ? "no_data"
      : !lastOk || now - Date.parse(lastOk) > overdueH * 3_600_000
        ? "overdue"
        : "ok";
  return { label, status, lastOk, task: task ? toFeedTask(task) : null };
}

/**
 * The work-mode "Canvas and email" card: one Canvas row and one row per mailbox (the `email.<label>` feeds and the open
 * gmail feed-health tasks, matched case-insensitively), or one "Email (all mailboxes)" row from the aggregate `email`
 * feed while no `email.<label>` feed exists. Failing (an open task) wins over overdue.
 */
export function deriveFeedHealth(feeds: Feed[], tasks: Task[], now: number): FeedHealthCard {
  const open = tasks.filter(isFeedHealth);
  const rows = [row("Canvas", feeds.filter((f) => f.feed === "canvas"), open.find((t) => t.source === "canvas"), CANVAS_OVERDUE_H, now)];

  const gmail = open.filter((t) => t.source === "gmail");
  const mailboxOf = (t: Task) => text(t.meta.mailbox);
  const labels = new Map<string, string>();
  for (const f of feeds) if (f.feed.startsWith("email.")) labels.set(f.feed.slice(6), f.feed.slice(6));
  for (const t of gmail) {
    const m = mailboxOf(t);
    if (m) labels.set(m.toLowerCase(), m);
  }
  const aggregateTask = gmail.find((t) => !mailboxOf(t));
  if (!feeds.some((f) => f.feed.startsWith("email.")) || aggregateTask) {
    rows.push(row("Email (all mailboxes)", feeds.filter((f) => f.feed === "email"), aggregateTask, EMAIL_OVERDUE_H, now));
  }
  for (const [key, label] of labels) {
    const task = gmail.find((t) => mailboxOf(t)?.toLowerCase() === key);
    rows.push(row(label, feeds.filter((f) => f.feed === `email.${key}`), task, EMAIL_OVERDUE_H, now));
  }

  const tone: CardTone = rows.some((r) => r.status === "failing" || r.status === "overdue")
    ? "red"
    : rows.every((r) => r.status === "no_data")
      ? "muted"
      : "green";
  return { rows, tone };
}
