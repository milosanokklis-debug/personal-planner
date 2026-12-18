import type { Db } from "@/lib/db";

import { addDays, getCalendarRange, localDay, type CalendarItem } from "./calendar";
import { listTasks, taskRank, type Task } from "./tasks";

export type Today = { today: string; agenda: CalendarItem[]; tasks: Task[] };

const TOP_TASKS = 5;
const urgent = (t: Task, today: string) => (taskRank(t, today) <= 1 ? 0 : 1);

/** The local day of `now` in `tz`: its agenda (all-day first, then by start) and the top open tasks. */
export function getToday(db: Db, userId: string, now: Date, tz: string): Today {
  const today = localDay(now.getTime(), tz);
  const agenda = getCalendarRange(db, userId, today, addDays(today, 1), tz)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  const tasks = listTasks(db, userId, { today })
    .filter((t) => !t.done)
    .sort((a, b) => urgent(a, today) - urgent(b, today) || (b.priority ?? 0) - (a.priority ?? 0) || taskRank(a, today) - taskRank(b, today))
    .slice(0, TOP_TASKS);
  return { today, agenda, tasks };
}
