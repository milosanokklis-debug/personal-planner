import { describe, expect, it, vi } from "vitest";

import { loadCalendarItems } from "@/components/calendar/data";
import * as layout from "@/components/calendar/layout";
import { migrate, openDb, upsertEvent } from "@/lib/db";

vi.hoisted(() => {
  process.env.TZ = "Pacific/Kiritimati";
});

/* eslint-disable @typescript-eslint/no-explicit-any */
type Item = Record<string, any>;
const L = layout as any;
const mk = (id: string, start: string, end: string, extra: Item = {}): Item => ({
  id, kind: "event", title: id, start, end, allDay: false, ...extra,
});
const day = (items: Item[], date: string): any => L.dayLayout(items, date, 56);
const overlap = (a: any, b: any) => {
  for (const p of [a, b]) for (const k of ["left", "width", "topPx", "heightPx"]) expect(Number.isFinite(p[k])).toBe(true);
  return a.left < b.left + b.width - 1e-9 && b.left < a.left + a.width - 1e-9 &&
    a.topPx < b.topPx + b.heightPx - 1e-9 && b.topPx < a.topPx + a.heightPx - 1e-9;
};

// Dec 2026 is EST (UTC-5): 10:00 ET = 15:00Z.
const z = (h: number, m = 0) => `2026-12-16T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00.000Z`;

describe("AC-2.1 column layout", () => {
  it("AC-2.1 three mutually overlapping events split width in thirds", () => {
    const d = day([mk("a", z(15), z(17)), mk("b", z(15, 30), z(17)), mk("c", z(16), z(17))], "2026-12-16");
    expect(d.timed).toHaveLength(3);
    for (const p of d.timed) {
      expect(p.lanes).toBe(3);
      expect(p.width).toBeCloseTo(1 / 3, 4);
    }
    expect(new Set(d.timed.map((p: any) => p.left.toFixed(4))).size).toBe(3);
  });
  it("AC-2.1 B and C share a column when only A overlaps both; no rects intersect", () => {
    const d = day([mk("a", z(15), z(18)), mk("b", z(15), z(16)), mk("c", z(16, 30), z(17, 30))], "2026-12-16");
    const by = (id: string) => d.timed.find((p: any) => p.item.id === id);
    expect(by("b").lane).toBe(by("c").lane);
    expect(by("a").lane).not.toBe(by("b").lane);
    const t = d.timed;
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) expect(overlap(t[i], t[j])).toBe(false);
  });
});

describe("AC-2.2 expansion", () => {
  it("AC-2.2 an item whose right-hand columns are free over its span is wider than 1/lanes", () => {
    // a col0 15-18, b col1 15-16, c col2 15-16, d col1 16:30-17:30 (col2 free then)
    const d = day(
      [mk("a", z(15), z(18)), mk("b", z(15), z(16)), mk("c", z(15), z(16)), mk("d", z(16, 30), z(17, 30))],
      "2026-12-16",
    );
    const by = (id: string) => d.timed.find((p: any) => p.item.id === id);
    expect(by("d").lanes).toBe(3);
    expect(by("d").width).toBeGreaterThan(1 / 3 + 1e-9);
    expect(by("d").width).toBeCloseTo(2 / 3, 4);
    expect(by("d").left).toBeCloseTo(1 / 3, 4);
    expect(by("a").width).toBeCloseTo(1 / 3, 4);
    const t = d.timed;
    for (let i = 0; i < t.length; i++) for (let j = i + 1; j < t.length; j++) expect(overlap(t[i], t[j])).toBe(false);
  });
});

describe("AC-2.3 overflow", () => {
  it("AC-2.3 seven concurrent events render 4 columns and report 3 in one more entry", () => {
    const evs = Array.from({ length: 7 }, (_, i) => mk(`e${i}`, z(15), z(16)));
    const d = day(evs, "2026-12-16");
    expect(d.timed).toHaveLength(4);
    expect(d.timed.every((p: any) => p.lanes === 4)).toBe(true);
    expect(d.more).toHaveLength(1);
    expect(d.more[0].count).toBe(3);
    expect(d.more[0].ids).toHaveLength(3);
    const shown = d.timed.map((p: any) => p.item.id);
    expect([...shown, ...d.more[0].ids].sort()).toEqual(evs.map((e) => e.id).sort());
    expect(d.more[0].lane).toBeGreaterThanOrEqual(0);
    expect(d.more[0].lane).toBeLessThanOrEqual(3);
    // all seven start at 10:00 ET (15:00Z) = 10*56px; the more entry sits at that cluster start
    const clusterTop = Math.min(...d.timed.map((p: any) => p.topPx));
    expect(clusterTop).toBeCloseTo(10 * 56, 4);
    expect(d.more[0].topPx).toBeCloseTo(clusterTop, 4);
  });
});

describe("AC-2.4 minimum height and due items", () => {
  it("AC-2.4 15-minute timed item is at least 22px tall", () => {
    const d = day([mk("q", z(15), z(15, 15))], "2026-12-16");
    expect(d.timed).toHaveLength(1);
    expect(d.timed[0].heightPx).toBeGreaterThanOrEqual(22);
  });
  it("AC-2.4 zero-length item goes to due, not timed", () => {
    const d = day([mk("zero", z(15), z(15))], "2026-12-16");
    expect(d.timed).toHaveLength(0);
    expect(d.due.map((i: any) => i.id)).toEqual(["zero"]);
  });
  it("AC-2.4 assignment goes to due, not timed", () => {
    const d = day([mk("hw", z(15), z(16), { eventKind: "assignment" })], "2026-12-16");
    expect(d.timed).toHaveLength(0);
    expect(d.due.map((i: any) => i.id)).toEqual(["hw"]);
  });
  it("AC-2.4 items count as at least 22px tall for overlap", () => {
    // 10 min and 10 min, 20 min apart: ~9px each, but 22px minimum makes them collide visually
    const d = day([mk("p", z(15), z(15, 10)), mk("q", z(15, 20), z(15, 30))], "2026-12-16");
    expect(d.timed).toHaveLength(2);
    expect(d.timed[0].lane).not.toBe(d.timed[1].lane);
  });
  it("AC-2.4 Canvas due item at 23:59 ET lands in due on its ET date only", () => {
    // 23:59 EST on 2026-12-16 = 04:59Z on 2026-12-17
    const due = mk("cdue", "2026-12-17T04:59:00.000Z", "2026-12-17T04:59:00.000Z", { eventKind: "assignment", source: "canvas" });
    const w = L.weekLayout([due], "2026-12-16", 56);
    const on = (dt: string) => w.days.find((x: any) => x.date === dt);
    expect(on("2026-12-16").due.map((i: any) => i.id)).toEqual(["cdue"]);
    expect(on("2026-12-17").due).toEqual([]);
  });
  it("AC-2.4 weekLayout exposes due and more per day", () => {
    const w = L.weekLayout([mk("zero", z(15), z(15))], "2026-12-16", 56);
    const dd = w.days.find((x: any) => x.date === "2026-12-16");
    expect(dd.due.map((i: any) => i.id)).toEqual(["zero"]);
    expect(dd.more).toEqual([]);
  });
});

describe("AC-2.5 all-day and multi-day", () => {
  it("AC-2.5 UTC-style all-day item appears in allDay only on its date", () => {
    const it = mk("ad", "2026-12-18T00:00:00.000Z", "2026-12-19T00:00:00.000Z", { allDay: true });
    const w = L.weekLayout([it], "2026-12-17", 56);
    const get = (dt: string) => w.days.find((x: any) => x.date === dt);
    expect(get("2026-12-18").allDay.map((i: any) => i.id)).toEqual(["ad"]);
    expect(get("2026-12-18").timed).toHaveLength(0);
    expect(get("2026-12-17").allDay).toEqual([]);
    expect(get("2026-12-19").allDay).toEqual([]);
  });
  it("AC-2.5 all-day 12-16T00Z..12-19T00Z is in allDay on 16,17,18 and not 19 (end exclusive)", () => {
    const span = mk("span", "2026-12-16T00:00:00.000Z", "2026-12-19T00:00:00.000Z", { allDay: true });
    const w = L.weekLayout([span], "2026-12-17", 56);
    const get = (dt: string) => w.days.find((x: any) => x.date === dt);
    for (const dt of ["2026-12-16", "2026-12-17", "2026-12-18"]) {
      expect(get(dt).allDay.map((i: any) => i.id)).toEqual(["span"]);
    }
    expect(get("2026-12-19").allDay).toEqual([]);
  });
  it("AC-2.5 timed event spanning >= 24h is in allDay of each spanned ET date, never timed", () => {
    const it = mk("trip", "2026-12-16T15:00:00.000Z", "2026-12-18T15:00:00.000Z");
    const w = L.weekLayout([it], "2026-12-17", 56);
    for (const dt of ["2026-12-16", "2026-12-17", "2026-12-18"]) {
      const d = w.days.find((x: any) => x.date === dt);
      expect(d.allDay.map((i: any) => i.id)).toEqual(["trip"]);
      expect(d.timed).toHaveLength(0);
    }
    expect(w.days.find((x: any) => x.date === "2026-12-19").allDay).toEqual([]);
  });
  it("AC-2.5 23:00-01:00 ET splits at midnight with continuation flags", () => {
    const it = mk("late", "2026-12-18T04:00:00.000Z", "2026-12-18T06:00:00.000Z");
    const w = L.weekLayout([it], "2026-12-17", 56);
    const d1 = w.days.find((x: any) => x.date === "2026-12-17").timed.find((p: any) => p.item.id === "late");
    const d2 = w.days.find((x: any) => x.date === "2026-12-18").timed.find((p: any) => p.item.id === "late");
    expect(d1.continuesAfter).toBe(true);
    expect(d1.continuesBefore).toBe(false);
    expect(d2.continuesBefore).toBe(true);
    expect(d2.continuesAfter).toBe(false);
    expect(d1.topPx).toBeCloseTo(23 * 56, 4);
    expect(d1.top + d1.height).toBeCloseTo(100, 4);
    expect(d1.heightPx).toBeCloseTo(56, 4);
    expect(d2.topPx).toBe(0);
    expect(d2.heightPx).toBeCloseTo(56, 4);
  });
});

describe("AC-2.6 DST days", () => {
  it("AC-2.6 spring forward 2026-03-08: 09:00 ET is 9*hourPx, midnight is 0", () => {
    const nine = day([mk("n", "2026-03-08T13:00:00.000Z", "2026-03-08T14:00:00.000Z")], "2026-03-08");
    expect(nine.timed[0].topPx).toBeCloseTo(504, 4);
    const mid = day([mk("m", "2026-03-08T05:00:00.000Z", "2026-03-08T06:00:00.000Z")], "2026-03-08");
    expect(mid.timed[0].topPx).toBe(0);
  });
  it("AC-2.6 fall back 2026-11-01: 09:00 ET is 9*hourPx, midnight is 0", () => {
    const nine = day([mk("n", "2026-11-01T14:00:00.000Z", "2026-11-01T15:00:00.000Z")], "2026-11-01");
    expect(nine.timed[0].topPx).toBeCloseTo(504, 4);
    const mid = day([mk("m", "2026-11-01T04:00:00.000Z", "2026-11-01T05:00:00.000Z")], "2026-11-01");
    expect(mid.timed[0].topPx).toBe(0);
  });
});

describe("AC-2.7 loadCalendarItems dedupe and per-source fields", () => {
  const setup = () => {
    const db = openDb(":memory:");
    migrate(db);
    for (const u of ["u-1", "u-2"]) {
      db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
      for (const n of ["a", "b"]) {
        db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id) VALUES(?,?,?,?)").run(`la-${u}-${n}`, u, "google", `g-${u}-${n}`);
        db.prepare("INSERT INTO calendars(id,user_id,linked_account_id,external_id,name) VALUES(?,?,?,?,?)").run(`cal-${u}-${n}`, u, `la-${u}-${n}`, `ce-${n}`, `Cal ${n}`);
      }
    }
    return db;
  };
  const S = "2026-12-17T14:00:00.000Z";
  const E = "2026-12-17T15:00:00.000Z";
  const load = (db: any, u = "u-1") =>
    loadCalendarItems(db, u, "2026-12-01T00:00:00.000Z", "2027-01-01T00:00:00.000Z") as Item[];

  it("AC-2.7 same title/start/end from two google calendars is returned once with both calendars", () => {
    const db = setup();
    upsertEvent(db, { id: "e1", user_id: "u-1", source: "google:a", external_id: "x1", calendar_id: "cal-u-1-a", title: "Standup", start: S, end: E });
    upsertEvent(db, { id: "e2", user_id: "u-1", source: "google:b", external_id: "x2", calendar_id: "cal-u-1-b", title: "Standup", start: S, end: E });
    const out = load(db);
    expect(out).toHaveLength(1);
    expect(out[0].calendars.map((c: any) => c.id).sort()).toEqual(["cal-u-1-a", "cal-u-1-b"]);
    expect(out[0].calendars.map((c: any) => c.name).sort()).toEqual(["Cal a", "Cal b"]);
  });
  it("AC-2.7 different title or time is not merged", () => {
    const db = setup();
    upsertEvent(db, { id: "e1", user_id: "u-1", source: "google:a", external_id: "x1", calendar_id: "cal-u-1-a", title: "Standup", start: S, end: E });
    upsertEvent(db, { id: "e2", user_id: "u-1", source: "google:b", external_id: "x2", calendar_id: "cal-u-1-b", title: "Standup 2", start: S, end: E });
    upsertEvent(db, { id: "e3", user_id: "u-1", source: "google:b", external_id: "x3", calendar_id: "cal-u-1-b", title: "Standup", start: S, end: "2026-12-17T15:30:00.000Z" });
    expect(load(db).map((i) => i.id).sort()).toEqual(["e1", "e2", "e3"]);
  });
  it("AC-2.7 dedupe is scoped to the user", () => {
    const db = setup();
    upsertEvent(db, { id: "e1", user_id: "u-1", source: "google:a", external_id: "x1", calendar_id: "cal-u-1-a", title: "Standup", start: S, end: E });
    upsertEvent(db, { id: "e2", user_id: "u-2", source: "google:a", external_id: "x1", calendar_id: "cal-u-2-a", title: "Standup", start: S, end: E });
    const out = load(db);
    expect(out.map((i) => i.id)).toEqual(["e1"]);
    expect(out[0].calendars.map((c: any) => c.id)).toEqual(["cal-u-1-a"]);
  });
  it("AC-2.7 url comes from Canvas html_url and Google htmlLink in raw", () => {
    const db = setup();
    upsertEvent(db, {
      id: "c1", user_id: "u-1", source: "canvas", external_id: "c-x1", calendar_id: "cal-u-1-a", title: "HW 2", start: S, end: E,
      raw: JSON.stringify({ html_url: "https://canvas.example.test/courses/1/assignments/2" }),
    });
    upsertEvent(db, {
      id: "g1", user_id: "u-1", source: "google:a", external_id: "g-x1", calendar_id: "cal-u-1-a", title: "Lunch", start: S, end: E,
      raw: JSON.stringify({ htmlLink: "https://calendar.google.com/event?eid=lunch" }),
    });
    const byId = Object.fromEntries(load(db).map((i) => [i.id, i]));
    expect(byId.c1.url).toBe("https://canvas.example.test/courses/1/assignments/2");
    expect(byId.g1.url).toBe("https://calendar.google.com/event?eid=lunch");
  });
  it("AC-2.7 carries eventKind, location, url, source and calendarId", () => {
    const db = setup();
    upsertEvent(db, {
      id: "e1", user_id: "u-1", source: "canvas", external_id: "x1", calendar_id: "cal-u-1-a", title: "HW 1", start: S, end: E,
      location: "Room 5", raw: JSON.stringify({ htmlLink: "https://calendar.google.com/event?eid=abc" }),
    });
    db.prepare("UPDATE events SET kind='assignment' WHERE id='e1'").run();
    const [it] = load(db);
    expect(it.eventKind).toBe("assignment");
    expect(it.location).toBe("Room 5");
    expect(it.url).toBe("https://calendar.google.com/event?eid=abc");
    expect(it.source).toBe("canvas");
    expect(it.calendarId).toBe("cal-u-1-a");
  });
  it("AC-2.7 plain events default eventKind to event with null url", () => {
    const db = setup();
    upsertEvent(db, { id: "e1", user_id: "u-1", source: "google:a", external_id: "x1", title: "Plain", start: S, end: E });
    const [it] = load(db);
    expect(it.eventKind).toBe("event");
    expect(it.url ?? null).toBeNull();
    expect(it.calendarId ?? null).toBeNull();
  });
});
