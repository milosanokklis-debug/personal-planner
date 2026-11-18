// Interface pinned (implementer follows): essentials/obligations PUT `events` items are legacy {title,start,end} or weekly {title,days:number[](0=Sun..6=Sat),startMin,endMin} (user-tz local minutes).
// saveStep stores weekly items as events rows source='wizard', kind 'event'|'obligation', external_id `${seriesId}:${YYYY-MM-DD}`, raw JSON with a stable series id + days/startMin/endMin,
// and materializes the CURRENT Mon-Sun week (user tz) via `materializeWizardSeries(db, userId, now: Date)` exported from @/lib/wizard (idempotent, keyed by series+date).
// getWizardState returns one entry per series in the weekly shape. buildPlanFrame materializes the current week itself (AC-A3).
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import * as W from "@/lib/wizard";
import { removeMissing } from "@/lib/integrations/store";
import { PUSH_SQL } from "@/lib/integrations/google/planner-calendar";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { loadCalendarItems } from "@/components/calendar/data";
import { addUser } from "../fixtures/judgment/week";

const NOW = new Date("2026-11-11T15:00:00Z"); // Wednesday
const NEXT = new Date("2026-11-18T15:00:00Z");
const mat = (db: unknown, now: Date) => {
  expect(typeof (W as Record<string, unknown>).materializeWizardSeries).toBe("function");
  (W as unknown as { materializeWizardSeries: (d: unknown, u: string, n: Date) => void }).materializeWizardSeries(db, "u1", now);
};
const setup = (tz = "UTC") => {
  const db = openDb(":memory:"); migrate(db); addUser(db, "u1");
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), "u1", tz, "{}");
  return db;
};
const rows = (db: ReturnType<typeof setup>, kind = "event") =>
  db.prepare(`SELECT title, "start", "end", external_id, raw FROM events WHERE user_id='u1' AND source='wizard' AND kind=? ORDER BY "start"`).all(kind) as { title: string; start: string; end: string; external_id: string; raw: string }[];
const save = (db: unknown, step: "essentials" | "obligations", payload: unknown) => expect(() => W.saveStep(db as never, "u1", step, payload)).not.toThrow(); // failing here is an assertion, not a crash
const WEEKLY = { title: "Practice", days: [1, 3], startMin: 540, endMin: 600 };

describe("weekly wizard events (AC-A1)", () => {
  it("AC-A1 saveStep materializes this week's instances for each weekday", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW);
    const r = rows(db, "obligation");
    expect(r.map((x) => x.start)).toEqual(["2026-11-09T09:00:00.000Z", "2026-11-11T09:00:00.000Z"]);
    expect(r[0].end).toBe("2026-11-09T10:00:00.000Z");
    expect(r[0].external_id).toMatch(/^.+:2026-11-09$/);
    expect(JSON.parse(r[0].raw)).toMatchObject({ days: [1, 3], startMin: 540, endMin: 600 });
  });
  it("AC-A1 essentials weekly items are kind 'event'", () => {
    const db = setup();
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    mat(db, NOW);
    expect(rows(db, "event")).toHaveLength(2);
  });
  it("AC-A1 user tz: local minutes convert to UTC", () => {
    const db = setup("America/New_York");
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW);
    expect(rows(db, "obligation")[0].start).toBe("2026-11-09T14:00:00.000Z");
  });
  it("AC-A1 materialize is idempotent and next week gets its own instances", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW); mat(db, NOW);
    expect(rows(db, "obligation")).toHaveLength(2);
    mat(db, NEXT);
    expect(rows(db, "obligation").map((x) => x.start.slice(0, 10))).toEqual(["2026-11-09", "2026-11-11", "2026-11-16", "2026-11-18"]);
  });
  it("AC-A1 legacy one-off {title,start,end} still saves", () => {
    const db = setup();
    save(db, "obligations", { events: [{ title: "Dentist", start: "2026-11-12T16:00:00Z", end: "2026-11-12T17:00:00Z" }] });
    expect(rows(db, "obligation")).toHaveLength(1);
    mat(db, NOW);
    expect(rows(db, "obligation")).toHaveLength(1);
  });
  it("AC-A1 invalid weekly input throws and saves nothing", () => {
    const db = setup();
    expect(() => W.saveStep(db, "u1", "obligations", { events: [{ ...WEEKLY, days: [9] }] })).toThrow();
    expect(() => W.saveStep(db, "u1", "obligations", { events: [{ ...WEEKLY, endMin: 500 }] })).toThrow();
    expect(rows(db, "obligation")).toHaveLength(0);
  });
  it("AC-A1 getWizardState returns one weekly entry per series", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW);
    expect(W.getWizardState(db, "u1").data.obligations.events).toEqual([expect.objectContaining(WEEKLY)]);
  });
  it("AC-A1 re-saving replaces the series (no stale instances)", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW);
    save(db, "obligations", { events: [{ ...WEEKLY, days: [5] }] });
    mat(db, NOW);
    expect(rows(db, "obligation").map((x) => x.start.slice(0, 10))).toEqual(["2026-11-13"]);
  });
});

describe("weekly instances vs sync and push (AC-A2)", () => {
  it("AC-A2 survive removeMissing and stay out of the push set", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    mat(db, NOW);
    expect(rows(db, "obligation")).toHaveLength(2);
    removeMissing(db, "u1", "wizard", "", []);
    expect(rows(db, "obligation")).toHaveLength(2);
    removeMissing(db, "u1", "ics", "", []);
    removeMissing(db, "u1", "google", "", []);
    expect(rows(db, "obligation")).toHaveLength(2);
    expect(PUSH_SQL).toMatch(/^\(source != 'wizard' AND /); // PUSH_SQL's category column is planned_sessions-only, so check the rule text
  });
});

describe("plan run materializes the week (AC-A3)", () => {
  it("AC-A3 buildPlanFrame plans a stored weekly rule with no instances yet as fixed blocks", () => {
    const db = setup();
    db.prepare("INSERT OR REPLACE INTO wizard_progress(user_id,current_step,status,steps_done) VALUES('u1',5,'completed','[1,2,3,4,5]')").run();
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    db.prepare("DELETE FROM events WHERE user_id='u1'").run(); // a new week: rule stored, instances not yet made
    const f = buildPlanFrame(db, "u1", { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 3 * 86400000 }).input;
    const fixed = (f as unknown as { fixed: { title: string }[] }).fixed ?? [];
    expect(fixed.filter((x) => x.title === "Practice").length).toBeGreaterThan(0);
  });
});

describe("calendar shows wizard events as fixed", () => {
  it("a weekly wizard event has no triage row yet is essential, not tentative (ask), on the calendar", () => {
    const db = setup();
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    mat(db, NOW);
    const items = loadCalendarItems(db, "u1", "2026-11-09T00:00:00Z", "2026-11-16T00:00:00Z", "plan").filter((i) => i.title === "Practice");
    expect(items.length).toBe(2);
    expect(items.every((i) => i.triageClass === "essential")).toBe(true);
  });
});

describe("later weeks (calendar range)", () => {
  it("materializes a viewed future week, never past weeks, from the stored series", () => {
    const db = setup();
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    const W2 = W as unknown as { materializeWizardSeries: (d: unknown, u: string, n: Date, r?: { fromMs: number; toMs: number }) => void };
    W2.materializeWizardSeries(db, "u1", NOW, { fromMs: Date.parse("2026-11-16T00:00:00Z"), toMs: Date.parse("2026-11-23T00:00:00Z") });
    W2.materializeWizardSeries(db, "u1", NOW, { fromMs: Date.parse("2026-11-02T00:00:00Z"), toMs: Date.parse("2026-11-04T00:00:00Z") });
    const d = rows(db).map((x) => x.start.slice(0, 10));
    expect(d).toContain("2026-11-16");
    expect(d).toContain("2026-11-18");
    expect(d.some((x) => x < "2026-11-09")).toBe(false);
  });
});

describe("review fixes", () => {
  it("plan window crossing into next week yields fixed items for next-week days", () => {
    const db = setup();
    db.prepare("INSERT OR REPLACE INTO wizard_progress(user_id,current_step,status,steps_done) VALUES('u1',5,'completed','[1,2,3,4,5]')").run();
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    db.prepare("DELETE FROM events WHERE user_id='u1'").run();
    const f = buildPlanFrame(db, "u1", { now: NOW, boundaries: parseBoundaries({}), windowEnd: Date.parse("2026-11-20T00:00:00Z") }).input;
    const fixed = ((f as unknown as { fixed: { title: string; start: string }[] }).fixed ?? []).filter((x) => x.title === "Practice");
    expect(fixed.some((x) => String(x.start).startsWith("2026-11-16"))).toBe(true);
  });
  const prefsOf = (db: ReturnType<typeof setup>) => (db.prepare("SELECT prefs FROM user_settings WHERE user_id='u1'").get() as { prefs: string }).prefs;
  it("getSeries tolerates malformed prefs", () => {
    const db = setup();
    for (const p of ['{"wizardSeries":5}', '{"wizardSeries":{"a":1}}', "[1]", "null", '{"wizardSeries":[null,{"id":"x","kind":"event","title":"T","days":"1","startMin":1,"endMin":2},{"id":"y","kind":"event","title":"T","days":[1],"startMin":"a","endMin":2},{"id":"z","kind":"event","title":"T","days":[1],"startMin":1,"endMin":2}]}']) {
      db.prepare("UPDATE user_settings SET prefs=? WHERE user_id='u1'").run(p);
      expect(() => W.getWizardState(db, "u1")).not.toThrow();
    }
    expect(W.getWizardState(db, "u1").data.essentials.events).toHaveLength(1);
  });
  it("setSeries persists when prefs is valid JSON but not an object", () => {
    const db = setup();
    db.prepare("UPDATE user_settings SET prefs='[1,2]' WHERE user_id='u1'").run();
    save(db, "obligations", { events: [WEEKLY] });
    expect(W.getWizardState(db, "u1").data.obligations.events).toHaveLength(1);
    expect(JSON.parse(prefsOf(db)).wizardSeries).toHaveLength(1);
  });
  it("re-save keeps past weeks' instances and the other kind", () => {
    const db = setup();
    save(db, "obligations", { events: [WEEKLY] });
    save(db, "essentials", { rules: [], events: [WEEKLY] });
    mat(db, new Date("2026-11-04T15:00:00Z")); // earlier week
    const before = rows(db, "obligation").length;
    expect(rows(db, "obligation").some((x) => x.start < "2026-11-09")).toBe(true);
    W.saveStep(db as never, "u1", "obligations", { events: [{ ...WEEKLY, title: "Other" }] }, NOW);
    const r = rows(db, "obligation");
    expect(r.filter((x) => x.title === "Practice").some((x) => x.start < "2026-11-09")).toBe(true);
    expect(r.filter((x) => x.title === "Other").length).toBe(2);
    expect(before).toBeGreaterThan(0);
    expect(rows(db, "event").every((x) => x.title === "Practice")).toBe(true);
  });
});
