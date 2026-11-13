import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { fallbackClassify } from "@/lib/triage";
import { listQuestions } from "@/lib/triage/questions";
import { addUser, loadEvents, seedWeek } from "../fixtures/judgment/week";

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

// Fixtures are dated Feb 2026; pin the wall clock so stale-question checks see them as upcoming.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-02-02T09:00:00.000Z")); });
afterEach(() => { vi.useRealTimers(); });

const A = "u-a";
type Db = ReturnType<typeof openDb>;
function fresh(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  return db;
}

describe("step 4 leftovers: fallbackClassify questions", () => {
  it("AC-5.2 fallbackClassify `ask` events each create exactly one open confirm question, and only they do", () => {
    const db = fresh();
    seedWeek(db, A);
    setProfile(db, A, { job: "barista at Bean Co" }); // otherwise "Bean Co shift" is a fifth `ask`
    fallbackClassify(db, A, loadEvents(db, A));
    const asks = ["office", "club", "webinar", "newsletter"].map((k) => `ev-${k}`);
    const qs = listQuestions(db, A, "open").filter((q) => q.ref_type === "event");
    for (const id of asks) {
      const mine = qs.filter((q) => q.ref_id === id);
      expect(mine, id).toHaveLength(1);
      expect(mine[0].prompt).toMatch(/confirm/i);
    }
    expect(qs).toHaveLength(asks.length);
  });

  it("AC-5.2 running fallbackClassify again does not duplicate the confirm questions", () => {
    const db = fresh();
    seedWeek(db, A);
    setProfile(db, A, { job: "barista at Bean Co" }); // otherwise "Bean Co shift" is a fifth `ask`
    fallbackClassify(db, A, loadEvents(db, A));
    fallbackClassify(db, A, loadEvents(db, A));
    expect(listQuestions(db, A, "open").filter((q) => q.ref_type === "event")).toHaveLength(4);
  });
});
