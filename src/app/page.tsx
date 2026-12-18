import { DoorCard } from "@/components/home/door-card";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";

const count = (sql: string, ...args: string[]) => (getDb().prepare(sql).get(...args) as { n: number }).n;

export default async function Home() {
  const user = await requireUser();
  const todos = count("SELECT COUNT(*) AS n FROM todos WHERE user_id = ? AND done_at IS NULL", user.id);
  const today = count(
    `SELECT (SELECT COUNT(*) FROM events WHERE user_id = ? AND date("start") = date('now'))
          + (SELECT COUNT(*) FROM planned_sessions WHERE user_id = ? AND status = 'planned' AND date("start") = date('now')) AS n`,
    user.id, user.id,
  );
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-4 p-6 sm:flex-row">
      <div className="flex-1"><DoorCard href="/ops/work-mode" title="Work" summary={`${todos} open to-dos`} /></div>
      <div className="flex-1"><DoorCard href="/life" title="Calendar & productivity" summary={`${today} on today`} /></div>
    </main>
  );
}
