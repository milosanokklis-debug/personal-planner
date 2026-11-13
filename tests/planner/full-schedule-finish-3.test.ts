process.env.DATABASE_PATH = ":memory:";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyExtraction } from "@/lib/triage";
import { applyQuestionAnswer } from "@/lib/triage/answer";
import { listQuestions } from "@/lib/triage/questions";
import { getTriage } from "@/lib/triage/store";
import { addAccount, addEvent, addUser, loadEvents } from "../fixtures/judgment/week";

const db = () => getDb();
const U = "ufin3";
const TITLE = "Stats Lab";
const CONFIRM = /Please confirm: is "Stats Lab" a fixed commitment/;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
  migrate(db());
  db().prepare("DELETE FROM users").run();
  addUser(db(), U);
  addAccount(db(), U);
});
afterEach(() => vi.useRealTimers());

const doubtful = (ids: string[]) =>
  applyExtraction(db(), U, { events: ids.map((id) => ({ event_id: id, class: "essential" as const, reason: "class", confidence: 0.1 })), tasks: [], profile_suggestions: [], questions: [] }, loadEvents(db(), U));
const openConfirms = () => listQuestions(db(), U, "open").filter((q) => CONFIRM.test(q.prompt));
// 14:00 America/New_York: 18:00Z while EDT (2026-10-28), 19:00Z after DST ends on 2026-11-01 (2026-11-04).
const edt = (key: string) => addEvent(db(), U, { key, title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
const est = (key: string) => addEvent(db(), U, { key, title: TITLE, start: "2026-11-04T19:00:00.000Z", end: "2026-11-04T20:00:00.000Z" });

describe("full-schedule finish 3: series across DST", () => {
  it("AC-5.1 a weekly series spanning the DST change (same ET start, different UTC hour) is one question", () => {
    doubtful([edt("a"), est("b")]);
    expect(openConfirms()).toHaveLength(1);
  });
  it("AC-5.2 an instance at a different ET time of day is still a separate series", () => {
    const other = addEvent(db(), U, { key: "c", title: TITLE, start: "2026-11-04T20:00:00.000Z", end: "2026-11-04T21:00:00.000Z" });
    doubtful([edt("a"), other]);
    expect(openConfirms()).toHaveLength(2);
  });
});

describe("full-schedule finish 3: answered series", () => {
  it("AC-6.1 a newly synced instance of an answered series gets no new question", () => {
    const a = addEvent(db(), U, { key: "a", title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
    doubtful([a]);
    const q = openConfirms()[0];
    applyQuestionAnswer(db(), U, q, q.id, "required");
    const fresh = addEvent(db(), U, { key: "n", title: TITLE, start: "2026-10-29T18:00:00.000Z", end: "2026-10-29T19:00:00.000Z" });
    doubtful([fresh]);
    expect(openConfirms()).toHaveLength(0);
  });
  it("AC-6.2 the answered class is applied to the newly synced instance", () => {
    const a = addEvent(db(), U, { key: "a", title: TITLE, start: "2026-10-28T18:00:00.000Z", end: "2026-10-28T19:00:00.000Z" });
    doubtful([a]);
    const q = openConfirms()[0];
    applyQuestionAnswer(db(), U, q, q.id, "skip");
    const fresh = addEvent(db(), U, { key: "n", title: TITLE, start: "2026-10-29T18:00:00.000Z", end: "2026-10-29T19:00:00.000Z" });
    doubtful([fresh]);
    expect(getTriage(db(), U, fresh)?.class).toBe("noise");
    expect(getTriage(db(), U, fresh)?.answered).toBeTruthy();
  });
});
