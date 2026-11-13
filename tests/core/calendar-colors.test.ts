import { blockTypeOf } from "@/components/calendar/block-type";
import { describe, expect, it } from "vitest";

import type { SlottedItem } from "@/components/calendar/format";
import { loadCalendarItems } from "@/components/calendar/data";
import { itemTone } from "@/components/calendar/tone";
import { migrate, openDb, upsertEvent, type Db } from "@/lib/db";

const setup = (calIds: string[]) => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u-1", "sub-u-1", "u-1@x.test");
  calIds.forEach((id, i) => {
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES(?,?,?,?)").run(`la-${i}`, "u-1", "google", `g-${i}`);
    db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES(?,?,?,?,?)").run(id, "u-1", `la-${i}`, `ce-${i}`, `Cal ${id}`);
  });
  return db;
};
const hour = (day: number, h: number) => new Date(Date.UTC(2026, 11, day, h)).toISOString();
const load = (db: Db, from: string, to: string) => loadCalendarItems(db, "u-1", from, to);

const toneMap = (items: SlottedItem[]) => {
  const m = new Map<string | undefined, string>();
  for (const it of items) m.set(it.calendarId ?? it.calendars?.[0]?.id, itemTone(it));
  return m;
};

describe.each([
  ["cal-N", ["cal-1", "cal-2", "cal-3", "cal-4", "cal-5", "cal-6", "cal-7", "cal-8"]],
  ["names", ["primary", "work", "home", "school", "gym", "fam", "x1", "x2"]],
])("AC-C1 tone follows block type, not calendar (%s)", (_n, ids) => {
  it("AC-C1 same-title events on eight calendars share one tone; distinct titles differ", () => {
    const db = setup(ids);
    ids.forEach((id, i) =>
      upsertEvent(db, { id: `e${i}`, user_id: "u-1", source: "google:a", external_id: `x${i}`, calendar_id: id, title: "Dentist", start: hour(10, 8 + i), end: hour(10, 9 + i) }),
    );
    const items = load(db, hour(10, 0), hour(11, 0));
    expect(items).toHaveLength(8);
    expect(new Set(items.map((i) => itemTone(i))).size).toBe(1);
    const other = { ...items[0], title: "Physics class" };
    expect(itemTone(other)).not.toBe(itemTone(items[0]));
  });
});

describe("AC-C2 tone is stable across loads", () => {
  it("AC-C2 same calendar gets same tone for different date ranges", () => {
    const ids = ["primary", "work", "home", "school", "gym"];
    const db = setup(ids);
    ids.forEach((id, i) => {
      upsertEvent(db, { id: `a${i}`, user_id: "u-1", source: "google:a", external_id: `xa${i}`, calendar_id: id, title: `A${i}`, start: hour(7, 8 + i), end: hour(7, 9 + i) });
      upsertEvent(db, { id: `b${i}`, user_id: "u-1", source: "google:a", external_id: `xb${i}`, calendar_id: id, title: `B${i}`, start: hour(14, 8 + i), end: hour(14, 9 + i) });
    });
    const w1 = toneMap(load(db, hour(6, 0), hour(9, 0)));
    const w2 = toneMap(load(db, hour(13, 0), hour(16, 0)));
    expect(w1.size).toBe(5);
    expect(w2.size).toBe(5);
    for (const [id, tone] of w1) expect(w2.get(id)).toBe(tone);
  });
});

describe("AC-D dedupe", () => {
  it("AC-D1 distinct events with same title/time, same calendar and source stay separate", () => {
    const db = setup(["cal-1"]);
    const base = { user_id: "u-1", source: "google:a", calendar_id: "cal-1", title: "Focus", start: hour(10, 9), end: hour(10, 10) };
    upsertEvent(db, { ...base, id: "d1", external_id: "xd1" });
    upsertEvent(db, { ...base, id: "d2", external_id: "xd2" });
    expect(load(db, hour(10, 0), hour(11, 0))).toHaveLength(2);
  });
  it("AC-D2 same invite on two google accounts merges into one item with both calendars", () => {
    const db = setup(["cal-a", "cal-b"]);
    const base = { user_id: "u-1", title: "Invite", start: hour(10, 9), end: hour(10, 10) };
    upsertEvent(db, { ...base, id: "i1", source: "google:a", external_id: "xi1", calendar_id: "cal-a" });
    upsertEvent(db, { ...base, id: "i2", source: "google:b", external_id: "xi2", calendar_id: "cal-b" });
    const out = load(db, hour(10, 0), hour(11, 0));
    expect(out).toHaveLength(1);
    expect(out[0].calendars!.map((c) => c.id).sort()).toEqual(["cal-a", "cal-b"]);
  });
});

describe("AC-4.1 loaded events default to ask but are never soft", () => {
  it("AC-4.1 Dentist loads as event, Job1 as ob:job1", () => {
    const db = setup(["cal-1"]);
    upsertEvent(db, { id: "d", user_id: "u-1", source: "google:a", external_id: "xd", calendar_id: "cal-1", title: "Dentist", start: hour(10, 8), end: hour(10, 9) });
    upsertEvent(db, { id: "j", user_id: "u-1", source: "google:a", external_id: "xj", calendar_id: "cal-1", title: "Job1", start: hour(10, 10), end: hour(10, 11) });
    const items = load(db, hour(10, 0), hour(11, 0));
    const ids = items.map((i) => blockTypeOf(i).id).sort();
    expect(ids).toEqual(["event", "ob:job1"]);
  });
});
