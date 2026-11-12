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

  const dow = d.getUTCDay();
  const rules: { key: string; title: string }[] = [];
  if (old.length) rules.push({ key: "clean-old", title: `Clean out old emails (${old.length} promo-like messages older than 30 days in ${account})` });
  if (promo.length) rules.push({ key: "unsubscribe-top", title: "Unsubscribe from your top 3 bulk senders" });
  if (dow === 0 || dow === 1) rules.push({ key: "review-calendar", title: "Review this week's calendar" });
  if (d.getUTCDate() <= 7) rules.push({ key: "backup-files", title: "Back up/organise files" });

  const month = d.toISOString().slice(0, 7);
  const ref = (k: string) => `${k === "backup-files" ? month : week}:${k}`;
  const have = db.prepare("SELECT source_ref FROM todos WHERE user_id=? AND source='maintenance' AND source_ref LIKE ?")
    .all(userId, `${week}:%`) as { source_ref: string }[];
  const monthly = db.prepare("SELECT source_ref FROM todos WHERE user_id=? AND source='maintenance' AND source_ref=?")
    .all(userId, ref("backup-files")) as { source_ref: string }[];
  const done = new Set([...have, ...monthly].map((h) => h.source_ref));
  const ids: string[] = [];
  for (const r of rules) {
    if (have.length + (d.getUTCDate() <= 7 ? monthly.length : 0) + ids.length >= MAX_PER_WEEK) break;
    if (done.has(ref(r.key))) continue;
    const id = upsertSourceTodo(db, userId, { source: "maintenance", sourceRef: ref(r.key), title: r.title, estimateMin: 15 });
    db.prepare("UPDATE todos SET priority=0 WHERE id=? AND user_id=?").run(id, userId);
    ids.push(id);
  }
  return ids;
}
