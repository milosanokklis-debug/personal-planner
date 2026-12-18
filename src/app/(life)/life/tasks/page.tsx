import Link from "next/link";

import { TasksView, type TasksState } from "@/components/life/tasks-view";
import { requireUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db";
import { calendarTimezone, localDay } from "@/lib/life/calendar";
import { listTasks, type Task } from "@/lib/life/tasks";

const requestTime = () => Date.now();
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function TasksPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const sp = await searchParams;
  const db = getDb();
  const today = localDay(requestTime(), calendarTimezone(db, user.id, typeof sp.tz === "string" ? sp.tz : undefined));

  let tasks: Task[] = [];
  let state: TasksState;
  try {
    tasks = listTasks(db, user.id, { today });
    state = tasks.length ? "success" : "empty";
  } catch (e) {
    console.error("life tasks: loading failed", e);
    state = "error";
  }

  return (
    <>
      <header className="flex items-center gap-4 border-b border-lf-border px-4 py-4 md:px-6">
        <Link href="/life" className="text-sm underline">Life</Link>
        <h1 className="text-lg font-semibold">Tasks</h1>
      </header>
      <main id="main-content" tabIndex={-1} className="flex-1">
        <TasksView state={state} today={today} tasks={tasks} />
      </main>
    </>
  );
}
