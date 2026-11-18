import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { addRule, markAnswered, upsertTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

const A = "u-explicit";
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
  const id = addEvent(db, A, { key: "c", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", raw: other });
  return { db, id };
}
type Db = ReturnType<typeof setup>["db"];
const inFixed = (db: Db, id: string) =>
  buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 2 * 86400000 }).input.fixed.some((x) => x.ref === id);
const item = (db: Db, id: string) => loadCalendarItems(db, A, FROM, TO, "plan").find((i) => i.id === id);
const pick = (db: Db, id: string, essential: 0 | 1) =>
  db.prepare("INSERT INTO essential_rules(id,user_id,match_kind,match_value,essential) VALUES(?,?,?,?,?)").run(randomUUID(), A, "event", id, essential);

describe("explicit choice beats class-like on the calendar plan layer", () => {
  it("AC-1 a class-like event the user un-picked (essential_rules 0) is not shown as essential, as in the frame", () => {
    const { db, id } = setup();
    pick(db, id, 0);
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)).toBeDefined();
    expect(item(db, id)?.triageClass).not.toBe("essential");
  });
  it("AC-2 a class-like event answered noise is not on the plan layer, as in the frame", () => {
    const { db, id } = setup();
    upsertTriage(db, A, { eventId: id, class: "noise", reason: "t", confidence: 1, contentHash: "h" });
    markAnswered(db, A, id, "noise");
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)).toBeUndefined();
  });
  it("AC-3 a class-like event excluded by a triage rule is not shown as essential, as in the frame", () => {
    const { db, id } = setup();
    addRule(db, A, { titleNorm: "CS 101 Lecture", class: "noise", origin: "user" });
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)).toBeDefined();
    expect(item(db, id)?.triageClass).not.toBe("essential");
  });
  it("AC-4 an explicit essential pick is shown as essential", () => {
    const { db, id } = setup();
    pick(db, id, 1);
    expect(inFixed(db, id)).toBe(true);
    expect(item(db, id)?.triageClass).toBe("essential");
  });
  it("AC-5 a plain class-like event with no choice stays essential", () => {
    const { db, id } = setup();
    expect(inFixed(db, id)).toBe(true);
    expect(item(db, id)?.triageClass).toBe("essential");
  });
});
