import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { applyExtraction, fallbackClassify } from "@/lib/triage";
import { upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents, type EvSpec } from "../fixtures/judgment/week";

const A = "u-cls";
const NOW = new Date("2026-02-02T09:00:00.000Z");
const FROM = "2026-02-02T00:00:00.000Z";
const TO = "2026-02-05T00:00:00.000Z";
const other = { status: "confirmed", organizer: { self: false }, attendees: [{ self: true, responseStatus: "needsAction" }] };

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
type Db = ReturnType<typeof setup>;
const frame = (db: Db) => buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 2 * 86400000 }).input;
const refs = (xs: { ref: string }[]) => xs.map((x) => x.ref);
const ev = (db: Db, s: Partial<EvSpec> & { key: string }) => addEvent(db, A, { title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", raw: other, ...s });
const tri = (db: Db, id: string, cls: string) =>
  upsertTriage(db, A, { eventId: id, class: cls as "noise", reason: "test", confidence: 0.9, contentHash: "h" });
const planIds = (db: Db) => loadCalendarItems(db, A, FROM, TO, "plan").map((i) => i.id);

const inPlan = (db: Db, id: string) => planIds(db).includes(id);
const inFrame = (db: Db, id: string) => refs([...frame(db).fixed, ...frame(db).soft]).includes(id);
const TS = "2026-02-02T14:00:00Z";

describe("AC-1.1 class events reach the frame as fixed", () => {
  for (const cls of ["optional", "ask", "noise"]) {
    it(`AC-1.1 a class-like title stored as ${cls} is in fixed, not soft, and on the plan layer`, () => {
      const db = setup();
      const id = ev(db, { key: "c" });
      tri(db, id, cls);
      const f = frame(db);
      expect(refs(f.fixed)).toContain(id);
      expect(refs(f.soft)).not.toContain(id);
      expect(inPlan(db, id)).toBe(true);
    });
  }
  for (const cls of ["noise", "optional"]) {
    it(`AC-1.1 control: a timed non-class event stored ${cls} is out of the frame and off the plan layer`, () => {
      const db = setup();
      const id = ev(db, { key: "nc", title: "Robotics club social" });
      tri(db, id, cls);
      expect(inFrame(db, id)).toBe(false);
      expect(inPlan(db, id)).toBe(false);
    });
  }
  it("AC-1.1 kind=academic with a non-class title and transparent/not-organizer is fixed and on plan even if stored optional", () => {
    const db = setup();
    const id = ev(db, { key: "k", title: "Intro", kind: "academic", raw: { ...other, transparency: "transparent" } });
    tri(db, id, "optional");
    expect(refs(frame(db).fixed)).toContain(id);
    expect(inPlan(db, id)).toBe(true);
  });
  it("AC-1.1 fallback classifier output on a class leaves it fixed in the frame", () => {
    const db = setup();
    const id = ev(db, { key: "f", title: "Biology Seminar", raw: { ...other, transparency: "transparent" } });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(refs(frame(db).fixed)).toContain(id);
    expect(inPlan(db, id)).toBe(true);
  });
  it("AC-1.1 extractor optional/noise on a class still gives fixed in the frame and on plan", () => {
    const db = setup();
    const a = ev(db, { key: "a" });
    const b = ev(db, { key: "b", title: "Chem Lab", start: "2026-02-02T16:00:00Z" });
    applyExtraction(db, A, { events: [
      { event_id: a, class: "optional", reason: "x", confidence: 0.9 },
      { event_id: b, class: "noise", reason: "x", confidence: 0.9 },
    ], tasks: [], questions: [], profile_suggestions: [] }, loadEvents(db, A));
    const f = frame(db);
    expect(refs(f.fixed)).toEqual(expect.arrayContaining([a, b]));
    expect(refs(f.soft)).not.toContain(a);
    expect(refs(f.soft)).not.toContain(b);
    expect(planIds(db)).toEqual(expect.arrayContaining([a, b]));
  });
  it("AC-1.1 control: extractor noise on a non-class event stays out of frame and off plan", () => {
    const db = setup();
    const id = ev(db, { key: "xn", title: "Robotics club social" });
    applyExtraction(db, A, { events: [{ event_id: id, class: "noise", reason: "x", confidence: 0.9 }], tasks: [], questions: [], profile_suggestions: [] }, loadEvents(db, A));
    expect(inFrame(db, id)).toBe(false);
    expect(inPlan(db, id)).toBe(false);
  });
  for (const second of ["essential", "noise"]) {
    it(`AC-1.1 the same class on two calendars is one copy in frame and calendar data (duplicate stored ${second})`, () => {
      const db = setup();
      const a = ev(db, { key: "d1" });
      const b = ev(db, { key: "d2", cal: "cal-work" });
      tri(db, a, "essential");
      tri(db, b, second);
      const f = frame(db);
      expect([...f.fixed, ...f.soft].filter((x) => [a, b].includes(x.ref))).toHaveLength(1);
      expect(refs(f.fixed).filter((r) => [a, b].includes(r))).toHaveLength(1);
      expect(planIds(db).filter((i) => [a, b].includes(i))).toHaveLength(1);
    });
  }
  it("AC-1.1 the same class at two different start times stays two items", () => {
    const db = setup();
    const a = ev(db, { key: "t1", start: TS });
    const b = ev(db, { key: "t2", start: "2026-02-03T14:00:00Z", cal: "cal-work" });
    tri(db, a, "essential");
    tri(db, b, "noise");
    expect(refs(frame(db).fixed).filter((r) => [a, b].includes(r))).toHaveLength(2);
    expect(planIds(db).filter((i) => [a, b].includes(i))).toHaveLength(2);
  });
  it("AC-1.1 cancelled and declined classes are still not shown", () => {
    const db = setup();
    const c = ev(db, { key: "x", raw: { status: "cancelled" } });
    const d = ev(db, { key: "y", title: "Math Class", raw: { status: "confirmed", attendees: [{ self: true, responseStatus: "declined" }] } });
    tri(db, c, "essential");
    tri(db, d, "essential");
    expect(inFrame(db, c)).toBe(false);
    expect(inFrame(db, d)).toBe(false);
    expect(planIds(db)).not.toContain(c);
    expect(planIds(db)).not.toContain(d);
  });
  it("AC-1.1 a class on an excluded calendar is absent from fixed, soft and the plan layer", () => {
    const db = setup();
    const id = ev(db, { key: "z" });
    db.prepare("UPDATE calendars SET included = 0 WHERE id = ?").run(`cal-main-${A}`);
    tri(db, id, "optional");
    const f = frame(db);
    expect(refs(f.fixed)).not.toContain(id);
    expect(refs(f.soft)).not.toContain(id);
    expect(planIds(db)).not.toContain(id);
  });
});

describe("AC-1.2 one rule for ask", () => {
  const ask = (id: string) => ({ events: [{ event_id: id, class: "ask" as const, reason: "unclear", confidence: 0.4 }], tasks: [], questions: [], profile_suggestions: [] });
  it("AC-1.2 an extractor ask is stored essential-assumed and lands in fixed (non-class event)", () => {
    const db = setup();
    const id = ev(db, { key: "m", title: "Dentist", raw: other });
    applyExtraction(db, A, ask(id), loadEvents(db, A));
    const f = frame(db);
    expect(refs(f.fixed)).toContain(id);
    expect(refs(f.soft)).not.toContain(id);
    expect(planIds(db)).toContain(id);
  });
  it("AC-1.2 an untriaged non-class event stays soft", () => {
    const db = setup();
    const id = ev(db, { key: "u", title: "Dentist" });
    const f = frame(db);
    expect(refs(f.soft)).toContain(id);
    expect(refs(f.fixed)).not.toContain(id);
  });
  it("AC-1.2 a stored ask row is treated as essential everywhere (frame fixed, calendar shows it essential)", () => {
    const db = setup();
    const id = ev(db, { key: "s", title: "Dentist" });
    tri(db, id, "ask");
    expect(refs(frame(db).fixed)).toContain(id);
    expect(loadCalendarItems(db, A, FROM, TO, "plan").find((i) => i.id === id)?.triageClass).toBe("essential");
  });
});

describe("AC-1.3 regression: classes survive noise/optional", () => {
  it("AC-1.3 class stored noise still lands in fixed", () => {
    const db = setup();
    const id = ev(db, { key: "n", title: "Spanish Recitation" });
    tri(db, id, "noise");
    expect(refs(frame(db).fixed)).toContain(id);
    expect(inPlan(db, id)).toBe(true);
  });
  it("AC-1.3 class stored optional with no goal and not kept lands in fixed", () => {
    const db = setup();
    const id = ev(db, { key: "o", title: "Physics Lab" });
    tri(db, id, "optional");
    expect(refs(frame(db).fixed)).toContain(id);
    expect(inPlan(db, id)).toBe(true);
  });
  it("AC-1.3 extractor essential with confidence 0.3 on a class ends up fixed", () => {
    const db = setup();
    const id = ev(db, { key: "l" });
    applyExtraction(db, A, { events: [{ event_id: id, class: "essential", reason: "x", confidence: 0.3 }], tasks: [], questions: [], profile_suggestions: [] }, loadEvents(db, A));
    expect(refs(frame(db).fixed)).toContain(id);
  });
});

describe("AC-1.4 all-day classes", () => {
  it("AC-1.4 loadCalendarItems keeps an all-day class on the plan layer with allDay true, even if noise", () => {
    const db = setup();
    const id = ev(db, { key: "ad", title: "CS 101 Lecture", start: "2026-02-03T00:00:00Z", end: "2026-02-04T00:00:00Z" });
    db.prepare("UPDATE events SET all_day = 1 WHERE id = ?").run(id);
    tri(db, id, "noise");
    const it = loadCalendarItems(db, A, FROM, TO, "plan").find((i) => i.id === id);
    expect(it?.allDay).toBe(true);
  });
  it("AC-1.4 an all-day class optional and not kept is also kept; frame has no timed block for it", () => {
    const db = setup();
    const id = ev(db, { key: "ad2", title: "Chem Lab", start: "2026-02-03T00:00:00Z", end: "2026-02-04T00:00:00Z" });
    db.prepare("UPDATE events SET all_day = 1 WHERE id = ?").run(id);
    tri(db, id, "optional");
    expect(loadCalendarItems(db, A, FROM, TO, "plan").find((i) => i.id === id)?.allDay).toBe(true);
    const f = frame(db);
    expect(refs([...f.fixed, ...f.soft])).not.toContain(id);
  });
  it("AC-1.4 control: an all-day non-class noise event stays hidden on the plan layer", () => {
    const db = setup();
    const id = ev(db, { key: "adn", title: "Sam OOO", start: "2026-02-03T00:00:00Z", end: "2026-02-04T00:00:00Z" });
    db.prepare("UPDATE events SET all_day = 1 WHERE id = ?").run(id);
    tri(db, id, "noise");
    expect(inPlan(db, id)).toBe(false);
  });
});
