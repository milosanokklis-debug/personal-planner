import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "@/lib/db";
import { buildMonthGrid, calendarTimezone, getCalendarRange, viewRange } from "@/lib/life/calendar";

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

describe("getCalendarRange", () => {
  it("returns only the user's events and sessions in range, sorted, across a month boundary", () => {
    const db = setup();
    event(db, "u-a", "Late Jan", "2026-01-31T22:00:00.000Z", "2026-01-31T23:00:00.000Z");
    event(db, "u-a", "Feb standup", "2026-02-01T09:00:00.000Z", "2026-02-01T09:30:00.000Z");
    event(db, "u-a", "March", "2026-03-10T09:00:00.000Z", "2026-03-10T10:00:00.000Z");
    event(db, "u-b", "Other user", "2026-02-01T08:00:00.000Z", "2026-02-01T09:00:00.000Z");
    session(db, "u-b", "Other session", "2026-02-02T10:00:00.000Z", "2026-02-02T11:00:00.000Z");
    session(db, "u-a", "Study", "2026-02-02T10:00:00.000Z", "2026-02-02T11:00:00.000Z");

    const items = getCalendarRange(db, "u-a", "2026-01-25", "2026-02-08", "UTC");
    expect(items.map((i) => [i.title, i.kind])).toEqual([
      ["Late Jan", "event"],
      ["Feb standup", "event"],
      ["Study", "session"],
    ]);
    expect(items[0].days).toEqual(["2026-01-31"]);
  });

  it("puts an all-day multi-day event on every day it covers (end exclusive)", () => {
    const db = setup();
    event(db, "u-a", "Trip", "2026-01-30T00:00:00.000Z", "2026-02-02T00:00:00.000Z", true);
    const [trip] = getCalendarRange(db, "u-a", "2026-01-25", "2026-02-08", "America/New_York");
    expect(trip.allDay).toBe(true);
    expect(trip.days).toEqual(["2026-01-30", "2026-01-31", "2026-02-01"]);
    expect(getCalendarRange(db, "u-a", "2026-01-31", "2026-02-01", "Pacific/Auckland")[0].days).toEqual(["2026-01-31"]);
  });

  it("buckets a timed event by local day in the given timezone, near midnight", () => {
    const db = setup();
    event(db, "u-a", "Late night", "2026-02-01T03:00:00.000Z", "2026-02-01T04:00:00.000Z");
    expect(getCalendarRange(db, "u-a", "2026-02-01", "2026-02-02", "America/New_York")).toEqual([]);
    expect(getCalendarRange(db, "u-a", "2026-01-31", "2026-02-01", "America/New_York")[0].days).toEqual(["2026-01-31"]);
    expect(getCalendarRange(db, "u-a", "2026-02-01", "2026-02-02", "UTC")[0].days).toEqual(["2026-02-01"]);
  });

  it("handles the DST change day (America/New_York, 2026-03-08)", () => {
    const db = setup();
    event(db, "u-a", "Before midnight", "2026-03-09T03:30:00.000Z", "2026-03-09T03:45:00.000Z");
    event(db, "u-a", "After midnight", "2026-03-09T04:30:00.000Z", "2026-03-09T04:45:00.000Z");
    const items = getCalendarRange(db, "u-a", "2026-03-08", "2026-03-09", "America/New_York");
    expect(items.map((i) => i.title)).toEqual(["Before midnight"]);
  });

  it("an event spanning midnight shows on both days", () => {
    const db = setup();
    event(db, "u-a", "Overnight", "2026-02-01T22:00:00.000Z", "2026-02-02T02:00:00.000Z");
    expect(getCalendarRange(db, "u-a", "2026-02-01", "2026-02-08", "UTC")[0].days).toEqual(["2026-02-01", "2026-02-02"]);
  });
});

describe("buildMonthGrid", () => {
  it("returns weeks of 7 days starting Sunday, at most 6, with items per day", () => {
    const db = setup();
    event(db, "u-a", "Late Jan", "2026-01-31T22:00:00.000Z", "2026-01-31T23:00:00.000Z");
    event(db, "u-a", "Feb standup", "2026-02-01T09:00:00.000Z", "2026-02-01T09:30:00.000Z");
    const { from, to } = viewRange("month", "2026-02-15");
    const grid = buildMonthGrid("2026-02-15", getCalendarRange(db, "u-a", from, to, "UTC"));
    expect(grid).toHaveLength(4);
    expect(grid.every((w) => w.length === 7)).toBe(true);
    expect(grid[0][0]).toMatchObject({ date: "2026-02-01", inMonth: true });
    expect(grid[0][0].items.map((i) => i.title)).toEqual(["Feb standup"]);

    const may = buildMonthGrid("2026-05-01", []);
    expect(may).toHaveLength(6);
    expect(may[0][0]).toMatchObject({ date: "2026-04-26", inMonth: false });
    expect(may[5][6].date).toBe("2026-06-06");
  });
});

describe("viewRange", () => {
  it("gives day, Sunday-start week and the month grid range, end exclusive", () => {
    expect(viewRange("day", "2026-02-28")).toEqual({ from: "2026-02-28", to: "2026-03-01" });
    expect(viewRange("week", "2026-02-04")).toEqual({ from: "2026-02-01", to: "2026-02-08" });
    expect(viewRange("month", "2026-05-20")).toEqual({ from: "2026-04-26", to: "2026-06-07" });
  });
});

describe("calendarTimezone", () => {
  it("prefers the user's settings, then the given tz, then UTC", () => {
    const db = setup();
    expect(calendarTimezone(db, "u-a", "Europe/Berlin")).toBe("Europe/Berlin");
    expect(calendarTimezone(db, "u-a", "Not/AZone")).toBe("UTC");
    expect(calendarTimezone(db, "u-a", undefined)).toBe("UTC");
    db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES('s1','u-a','America/Chicago')").run();
    expect(calendarTimezone(db, "u-a", "Europe/Berlin")).toBe("America/Chicago");
  });
});
