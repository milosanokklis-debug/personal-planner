import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { applyExtraction, fallbackClassify } from "@/lib/triage";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

const A = "u-a";
const other = { status: "confirmed", organizer: { self: false }, attendees: [{ self: true, responseStatus: "needsAction" }] };
function fresh() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addAccount(db, A);
  return db;
}
const ext = (event_id: string, cls: "optional" | "ask" | "noise" | "essential", confidence = 0.9) =>
  ({ events: [{ event_id, class: cls, reason: "r", confidence }], tasks: [], questions: [], profile_suggestions: [] });
const T = "2026-02-02T14:00:00Z";

describe("AC-1.1 class events are essential in triage", () => {
  it("AC-1.1 fallback: transparent not-organizer class title is essential, not noise", () => {
    const db = fresh();
    const id = addEvent(db, A, { key: "c", title: "Biology Seminar", start: T, raw: { ...other, transparency: "transparent" } });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(getTriage(db, A, id)?.class).toBe("essential");
  });
  it("AC-1.1 fallback: kind=academic with a plain title is stored essential", () => {
    const db = fresh();
    const id = addEvent(db, A, { key: "ka", title: "Intro", start: T, kind: "academic", raw: { ...other, transparency: "transparent" } });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(getTriage(db, A, id)?.class).toBe("essential");
  });
  it("AC-1.1 fallback: a transparent not-organizer non-class event is not forced essential (control)", () => {
    const db = fresh();
    const id = addEvent(db, A, { key: "nc", title: "Robotics club social", start: T, raw: { ...other, transparency: "transparent" } });
    fallbackClassify(db, A, loadEvents(db, A));
    expect(getTriage(db, A, id)?.class).not.toBe("essential");
  });
  for (const cls of ["optional", "noise"] as const) {
    it(`AC-1.1 extractor ${cls} on a non-class event keeps its stored class (control)`, () => {
      const db = fresh();
      const id = addEvent(db, A, { key: "x", title: "Robotics club social", start: T, raw: other });
      applyExtraction(db, A, ext(id, cls), loadEvents(db, A));
      expect(getTriage(db, A, id)?.class).toBe(cls);
    });
  }
});

describe("AC-1.2 ask rule: an extractor ask is stored essential (assumed)", () => {
  it("AC-1.2 ask on a non-class event is stored essential with an assumed-fixed note", () => {
    const db = fresh();
    const id = addEvent(db, A, { key: "m", title: "Dentist", start: T, raw: other });
    applyExtraction(db, A, ext(id, "ask", 0.4), loadEvents(db, A));
    expect(getTriage(db, A, id)?.class).toBe("essential");
    const n = db.prepare("SELECT count(*) n FROM plan_notes WHERE note LIKE 'Assumed fixed%'").get() as { n: number };
    expect(n.n).toBeGreaterThan(0);
  });
});

describe("AC-1.3 low-confidence class essential", () => {
  it("AC-1.3 extractor essential with confidence 0.3 on a class stays stored essential", () => {
    const db = fresh();
    const id = addEvent(db, A, { key: "l", title: "CS 101 Lecture", start: T, raw: other });
    applyExtraction(db, A, ext(id, "essential", 0.3), loadEvents(db, A));
    expect(getTriage(db, A, id)?.class).toBe("essential");
  });
});
