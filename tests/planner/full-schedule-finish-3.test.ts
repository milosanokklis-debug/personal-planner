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
