import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "@/lib/db";
import { getToday } from "@/lib/life/today";

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const id of ["u-a", "u-b"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `g-${id}`, `${id}@x.test`);
  return db;
}
let n = 0;
function event(db: Db, userId: string, title: string, start: string, end: string, allDay = false) {
  n++;
  db.prepare(`INSERT INTO events(id,user_id,source,external_id,title,"start","end",all_day) VALUES(?,?,?,?,?,?,?,?)`)
    .run(`e${n}`, userId, "google", `x${n}`, title, start, end, allDay ? 1 : 0);
}
function session(db: Db, userId: string, title: string, start: string, end: string) {
  n++;
  db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end") VALUES(?,?,?,?,?)`).run(`s${n}`, userId, title, start, end);
}
function todo(db: Db, userId: string, title: string, o: { due?: string; priority?: number; done?: boolean } = {}) {
  n++;
  db.prepare("INSERT INTO todos(id,user_id,title,due,priority,done_at) VALUES(?,?,?,?,?,?)")
    .run(`t${n}`, userId, title, o.due ?? null, o.priority ?? null, o.done ? "2026-02-04T01:00:00.000Z" : null);
}

const tz = "America/New_York";
const now = new Date("2026-02-04T15:00:00.000Z");

describe("getToday", () => {
  it("returns only the local day's agenda, all-day first then by start, for this user", () => {
    const db = setup();
    event(db, "u-a", "Late yesterday ET", "2026-02-04T03:00:00.000Z", "2026-02-04T04:00:00.000Z");
    event(db, "u-a", "Lunch", "2026-02-04T17:00:00.000Z", "2026-02-04T18:00:00.000Z");
    session(db, "u-a", "Study", "2026-02-04T14:00:00.000Z", "2026-02-04T15:00:00.000Z");
    event(db, "u-a", "Holiday", "2026-02-04T00:00:00.000Z", "2026-02-05T00:00:00.000Z", true);
    event(db, "u-a", "Late tonight ET", "2026-02-05T03:00:00.000Z", "2026-02-05T04:00:00.000Z");
    event(db, "u-a", "Tomorrow ET", "2026-02-05T06:00:00.000Z", "2026-02-05T07:00:00.000Z");
    event(db, "u-b", "Not mine", "2026-02-04T16:00:00.000Z", "2026-02-04T17:00:00.000Z");

    const t = getToday(db, "u-a", now, tz);
    expect(t.today).toBe("2026-02-04");
    expect(t.agenda.map((i) => i.title)).toEqual(["Holiday", "Study", "Lunch", "Late tonight ET"]);
  });

  it("returns at most 5 open top tasks: overdue and today first, high priority first", () => {
    const db = setup();
    todo(db, "u-a", "Undated high", { priority: 3 });
    todo(db, "u-a", "Later", { due: "2026-02-09", priority: 3 });
    todo(db, "u-a", "Today low", { due: "2026-02-04", priority: 0 });
    todo(db, "u-a", "Overdue mid", { due: "2026-02-01", priority: 2 });
    todo(db, "u-a", "Today top", { due: "2026-02-04", priority: 3 });
    todo(db, "u-a", "Done today", { due: "2026-02-04", priority: 3, done: true });
    todo(db, "u-a", "Undated low");
    todo(db, "u-b", "Not mine", { due: "2026-02-04", priority: 3 });

    const t = getToday(db, "u-a", now, tz);
    expect(t.tasks.map((x) => x.title)).toEqual(["Today top", "Overdue mid", "Today low", "Later", "Undated high"]);
    expect(t.tasks.every((x) => !x.done)).toBe(true);
  });

  it("returns empty arrays when nothing is on", () => {
    expect(getToday(setup(), "u-a", now, tz)).toEqual({ today: "2026-02-04", agenda: [], tasks: [] });
  });
});
