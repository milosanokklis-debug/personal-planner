process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyExtraction } from "@/lib/triage";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { listQuestions } from "@/lib/triage/questions";
import { getEvent, setEventClass } from "@/lib/triage/actions";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

// Helper contract (AC-2): src/lib/triage/answer.ts already exports applyQuestionAnswer(db, userId, q:{ref_type,ref_id}, id, answer, text?, opts?).
// For a confirm question of a recurring series, "required"/"optional"/"skip" must apply the class to every FUTURE instance
// of the series (same normalized title + calendar_id, or same recurringEventId in raw), not only to q.ref_id.

const db = () => getDb();
const U = "ufin";
const DAY = 86_400_000;
const HOUR = 3_600_000;
const iso = (o: number) => new Date(Date.now() + o).toISOString();
const TITLE = "CS 301 Algorithms";
const CONFIRM = /Please confirm: is "CS 301 Algorithms" a fixed commitment/;

beforeEach(() => {
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});

const series = (n = 3, cal = "cal-main", raw: Record<string, unknown> = {}) =>
  Array.from({ length: n }, (_, i) => addEvent(db(), U, { key: `cs${cal}${i}`, title: TITLE, cal, start: iso((i + 1) * DAY), end: iso((i + 1) * DAY + HOUR), raw }));
const doubtful = (ids: string[]) =>
  applyExtraction(db(), U, { events: ids.map((id) => ({ event_id: id, class: "essential" as const, reason: "class", confidence: 0.1 })), tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
const openConfirms = () => listQuestions(db(), U, "open").filter((q) => CONFIRM.test(q.prompt));

describe("full-schedule finish: series inheritance by recurring id and calendar", () => {
  const fresh = (id: string) =>
    applyExtraction(db(), U, { events: [{ event_id: id, class: "essential", reason: "class", confidence: 0.1 }], tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
  it("AC-1.3 the recurring id in raw groups instances whose titles differ: the decided class is inherited", () => {
    const a = addEvent(db(), U, { key: "r0", title: "Algo lecture", start: iso(DAY), raw: { recurringEventId: "rec-1" } });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const b = addEvent(db(), U, { key: "r1", title: "Algo lecture (room 2)", start: iso(2 * DAY), raw: { recurringEventId: "rec-1" } });
    fresh(b);
    expect(getTriage(db(), U, b)?.class).toBe("noise");
    expect(getTriage(db(), U, b)?.answered).toBeTruthy();
  });
  it("AC-1.4 the same title on a different calendar is a different series and does not inherit", () => {
    const a = addEvent(db(), U, { key: "m0", title: TITLE, cal: "cal-main", start: iso(DAY) });
    setEventClass(db(), U, getEvent(db(), U, a)!, "noise");
    const w = addEvent(db(), U, { key: "w0", title: TITLE, cal: "cal-work", start: iso(2 * DAY) });
    fresh(w);
    expect(getTriage(db(), U, w)?.class).toBe("essential");
    expect(getTriage(db(), U, w)?.answered).toBeFalsy();
  });
});
