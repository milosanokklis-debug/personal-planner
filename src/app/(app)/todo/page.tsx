import { PageHeader } from "@/components/shell/page-header";
import { freezeUsedThisWeek } from "@/components/streak/week";
import { buildGroups } from "@/components/todo/helpers";
import { TodoView } from "@/components/todo/todo-view";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { recomputeStreaks } from "@/lib/streaks";
import { carryOver, getTodayView } from "@/lib/todos";

type StreakRow = { goal_id: string | null; current: number; best: number; freeze_used_week: string | null };

export default async function Page() {
  const user = await requireUser();
  const db = getDb();
  const view = getTodayView(db, user.id, new Date());
  carryOver(db, user.id, view.today); // idempotent; getTodayView already ran it
  recomputeStreaks(db, user.id, view.today);
  const rows = db
    .prepare('SELECT goal_id,"current",best,freeze_used_week FROM streaks WHERE user_id=?')
    .all(user.id) as StreakRow[];
  const overall = rows.find((r) => r.goal_id === null);
  const goals = db.prepare("SELECT id,title FROM goals WHERE user_id=? AND active=1 ORDER BY title").all(user.id) as {
    id: string;
    title: string;
  }[];
  const goalStreaks = goals.flatMap((g) => {
    const r = rows.find((x) => x.goal_id === g.id);
    return r && r.current > 0 ? [{ goal_id: g.id, title: g.title, current: r.current }] : [];
  });
  return (
    <>
      <PageHeader title="To-do" />
      <div className="p-4 md:p-8">
        <TodoView
          initialGroups={buildGroups(view)}
          streak={{
            current: overall?.current ?? 0,
            best: overall?.best ?? 0,
            freezeUsed: freezeUsedThisWeek(overall?.freeze_used_week ?? null, view.today),
          }}
          goalStreaks={goalStreaks}
        />
      </div>
    </>
  );
}
