process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyExtraction } from "@/lib/triage";
import { getEvent, setEventClass } from "@/lib/triage/actions";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

const db = () => getDb();
const U = "ufin3";
const TITLE = "Stats Lab";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});
afterEach(() => vi.useRealTimers());

describe("full-schedule finish 3: decided series", () => {
  it("AC-6.2 the decided class is applied to the newly synced instance of the series", () => {
    const a = addEvent(db(), U, { key: "a", title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const fresh = addEvent(db(), U, { key: "n", title: TITLE, start: "2026-10-29T18:00:00.000Z", end: "2026-10-29T19:00:00.000Z" });
    applyExtraction(db(), U, { events: [{ event_id: fresh, class: "essential", reason: "class", confidence: 0.1 }], tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
    expect(getTriage(db(), U, fresh)?.class).toBe("noise");
    expect(getTriage(db(), U, fresh)?.answered).toBeTruthy();
  });

  it("AC-6.2b a confident extraction of a series instance is not overwritten by a series member's answer", () => {
    const a = addEvent(db(), U, { key: "a", title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const fresh = addEvent(db(), U, { key: "n", title: TITLE, start: "2026-10-29T18:00:00.000Z", end: "2026-10-29T19:00:00.000Z" });
    applyExtraction(db(), U, { events: [{ event_id: fresh, class: "essential", reason: "class", confidence: 0.95 }], tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
    expect(getTriage(db(), U, fresh)?.class).toBe("essential");
    expect(getTriage(db(), U, fresh)?.answered).toBeFalsy();
  });
});

// 14:00 America/New_York: 18:00Z while EDT (2026-10-28), 19:00Z after DST ends on 2026-11-01 (2026-11-04).
describe("full-schedule finish 3: series across DST", () => {
  const tz = () => db().prepare("INSERT OR REPLACE INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(`us-${U}`, U, "America/New_York", "{}");
  const decided = () => {
    const a = addEvent(db(), U, { key: "a", title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    return a;
  };
  const doubtful = (id: string) =>
    applyExtraction(db(), U, { events: [{ event_id: id, class: "essential", reason: "class", confidence: 0.1 }], tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));

  it("AC-5.1 a decided instance passes its class to the same series' instance at the same ET time after the DST change", () => {
    tz();
    decided();
    const fresh = addEvent(db(), U, { key: "b", title: TITLE, start: "2026-11-04T19:00:00.000Z", end: "2026-11-04T20:00:00.000Z" });
    doubtful(fresh);
    expect(getTriage(db(), U, fresh)?.class).toBe("noise");
    expect(getTriage(db(), U, fresh)?.answered).toBeTruthy();
  });

  it("AC-5.2 an instance at a different ET time of day is a separate series and does not inherit", () => {
    tz();
    decided();
    const other = addEvent(db(), U, { key: "c", title: TITLE, start: "2026-11-04T20:00:00.000Z", end: "2026-11-04T21:00:00.000Z" });
    doubtful(other);
    expect(getTriage(db(), U, other)?.class).toBe("essential");
    expect(getTriage(db(), U, other)?.answered).toBeFalsy();
  });
});
