import type { Db } from "@/lib/db";
import { isPromoLike } from "@/lib/todos/email";
import { upsertSourceTodo } from "@/lib/todos/store";

type Mail = { sender: string | null; subject: string | null; snippet: string | null; account: string | null };
const MAX_PER_WEEK = 3;
const DAY = 86400000;

/** ISO-8601 week label, e.g. 2026-W06. */
function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const week = Math.ceil(((t.getTime() - Date.UTC(t.getUTCFullYear(), 0, 1)) / DAY + 1) / 7);
  return `${t.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

/** Creates rule-based maintenance todos (D18), at most 3 per ISO week. Returns the ids created now. Suggest only: never touches Gmail. */
export function createMaintenanceTodos(db: Db, userId: string, now: string): string[] {
  const d = new Date(now);
  const week = isoWeek(d);
  const mails = db.prepare(
    `SELECT e.sender, e.subject, e.snippet, a.account_email account, e.received_at received
       FROM email_items e LEFT JOIN linked_accounts a ON a.id=e.linked_account_id WHERE e.user_id=?`,
  ).all(userId) as (Mail & { received: string | null })[];
  const promo = mails.filter(isPromoLike);
  const old = promo.filter((m) => m.received && Date.parse(m.received) < d.getTime() - 30 * DAY);
  const account = old[0]?.account ?? promo[0]?.account ?? "your mailbox";

  const bySender = new Map<string, number>();
  for (const m of promo) if (m.sender) bySender.set(m.sender, (bySender.get(m.sender) ?? 0) + 1);
  const topSenders = [...bySender.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 3).map(([s]) => s);
  const dow = d.getUTCDay();
  const rules: { key: string; title: string }[] = [];
  if (old.length) rules.push({ key: "clean-old", title: `Clean out old emails (${old.length} promo-like messages older than 30 days in ${account})` });
  if (promo.length) rules.push({ key: "unsubscribe-top", title: "Unsubscribe from your top 3 bulk senders" });
  if (dow === 0 || dow === 1) rules.push({ key: "review-calendar", title: "Review this week's calendar" });
  if (d.getUTCDate() <= 7) rules.push({ key: "backup-files", title: "Back up/organise files" });

  const month = d.toISOString().slice(0, 7);
  const ref = (k: string) => `${k === "backup-files" ? month : week}:${k}`;
  const mine = db.prepare("SELECT source_ref, created_at FROM todos WHERE user_id=? AND source='maintenance'")
    .all(userId) as { source_ref: string; created_at: string }[];
  const done = new Set(mine.map((h) => h.source_ref));
  // The cap counts by the ISO week the to-do was created in, so it holds across month boundaries.
  const thisWeek = mine.filter((h) => { const t = new Date(h.created_at); return !Number.isNaN(t.getTime()) && isoWeek(t) === week; }).length;
  const ids: string[] = [];
  for (const r of rules) {
    if (thisWeek + ids.length >= MAX_PER_WEEK) break;
    if (done.has(ref(r.key))) continue;
    const id = upsertSourceTodo(db, userId, { source: "maintenance", sourceRef: ref(r.key), title: r.title, estimateMin: 15 });
    const why = r.key === "unsubscribe-top" ? `You get the most promo-like mail from: ${topSenders.join(", ")}. Gmail stays untouched; unsubscribe yourself.` : null;
    db.prepare("UPDATE todos SET priority=0, explainer=COALESCE(?, explainer), created_at=? WHERE id=? AND user_id=?").run(why, d.toISOString(), id, userId);
    ids.push(id);
  }
  return ids;
}
