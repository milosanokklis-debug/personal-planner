import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { loadCalendarItems } from "@/components/calendar/data";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { normalizeTitle } from "@/lib/triage/store";
import { addAccount, addEvent, addUser } from "../fixtures/judgment/week";

const A = "u-series-pick";
const NOW = new Date("2026-02-02T09:00:00.000Z");
const FROM = "2026-02-02T00:00:00.000Z";
const TO = "2026-02-05T00:00:00.000Z";
const other = { status: "confirmed", organizer: { self: false }, attendees: [{ self: true, responseStatus: "needsAction" }] };

function setup(over: { source?: string; externalId?: string; raw?: Record<string, unknown> }) {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  const id = addEvent(db, A, { key: "c", title: "CS 101 Lecture", start: "2026-02-02T14:00:00Z", source: over.source, raw: { ...other, ...over.raw } });
  if (over.externalId) db.prepare("UPDATE events SET external_id = ? WHERE id = ?").run(over.externalId, id);
  return { db, id };
}
type Db = ReturnType<typeof setup>["db"];
const inFixed = (db: Db, id: string) =>
  buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 2 * 86400000 }).input.fixed.some((x) => x.ref === id);
const item = (db: Db, id: string) => loadCalendarItems(db, A, FROM, TO, "plan").find((i) => i.id === id);
const rule = (db: Db, kind: string, value: string) =>
  db.prepare("INSERT INTO essential_rules(id,user_id,match_kind,match_value,essential) VALUES(?,?,?,?,?)").run(randomUUID(), A, kind, value, 0);

describe("an un-picked series or title rule reads the same in the frame and on the calendar plan layer", () => {
  it("series-ics: an ICS series un-pick (match value = uid) is not essential in either", () => {
    const { db, id } = setup({ source: "ics", externalId: "uid-1:2026-02-02T14:00:00Z" });
    rule(db, "series", "uid-1");
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)?.triageClass).not.toBe("essential");
  });
  it("series-google: a Google recurringEventId series un-pick is not essential in either", () => {
    const { db, id } = setup({ raw: { recurringEventId: "rec-1" } });
    rule(db, "series", "rec-1");
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)?.triageClass).not.toBe("essential");
  });
  it("title-rule: a title un-pick is not essential in either", () => {
    const { db, id } = setup({});
    rule(db, "title", normalizeTitle("CS 101 Lecture"));
    expect(inFixed(db, id)).toBe(false);
    expect(item(db, id)?.triageClass).not.toBe("essential");
  });
});
