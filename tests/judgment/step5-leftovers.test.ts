import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { setProfile } from "@/lib/memory/profile";
import { createMaintenanceTodos } from "@/lib/todos/maintenance";
import { upsertSourceTodo } from "@/lib/todos/store";
import { fallbackClassify } from "@/lib/triage";
import { listQuestions } from "@/lib/triage/questions";
import { addAccount, addEmail, addUser, loadEvents, seedWeek } from "../fixtures/judgment/week";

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

describe("step 4 leftovers: maintenance to-dos", () => {
  function promoDb(): Db {
    const db = fresh();
    const acc = addAccount(db, A, "me@gmail.test");
    const old = (k: string, sender: string, i: number) =>
      addEmail(db, A, acc, { key: `${k}${i}`, sender, subject: "Big sale", snippet: "unsubscribe here", received: `2025-09-${String(1 + i).padStart(2, "0")}T00:00:00Z` });
    for (let i = 0; i < 5; i++) old("d", "deals@shop.test", i);
    for (let i = 0; i < 3; i++) old("n", "newsletter@digest.test", i);
    for (let i = 0; i < 2; i++) old("p", "noreply@promo.test", i);
    old("x", "offers@minor.test", 0); // fourth-largest sender: not in the top 3
    return db;
  }
  const maint = (db: Db) =>
    db.prepare("SELECT title, explainer, source_ref FROM todos WHERE user_id=? AND source='maintenance' ORDER BY rowid").all(A) as
      { title: string; explainer: string | null; source_ref: string }[];
  // upsertSourceTodo stamps created_at with the wall clock, so the tests set created_at explicitly with a direct UPDATE.
  const setCreated = (db: Db, id: string, createdAt: string) => db.prepare("UPDATE todos SET created_at=? WHERE id=?").run(createdAt, id);
  // The source_ref label is deliberately a different week than created_at: only ISO-week-of-created_at counting passes.
  const seedMaint = (db: Db, ref: string, createdAt: string) => {
    const id = upsertSourceTodo(db, A, { source: "maintenance", sourceRef: ref, title: `seed ${ref}`, estimateMin: 15 });
    setCreated(db, id, createdAt);
  };

  it("AC-5.2 the unsubscribe maintenance to-do explainer names the top senders", () => {
    const db = promoDb();
    createMaintenanceTodos(db, A, "2025-11-03T09:00:00.000Z");
    const u = maint(db).find((r) => /unsubscribe from your top 3 bulk senders/i.test(r.title));
    expect(u).toBeDefined();
    expect(u!.explainer ?? "").toContain("deals@shop.test");
    expect(u!.explainer ?? "").toContain("newsletter@digest.test");
    expect(u!.explainer ?? "").toContain("noreply@promo.test");
    expect(u!.explainer ?? "").not.toContain("offers@minor.test");
  });

  it("AC-5.2 weekly cap: 2 todos created Sun Oct 26 and a run on Mon Nov 3 are different ISO weeks (3 more allowed)", () => {
    const db = promoDb();
    seedMaint(db, "2025-W45:legacy-a", "2025-10-26T12:00:00.000Z"); // label says week 45, created in week 43
    seedMaint(db, "2025-W45:legacy-b", "2025-10-26T13:00:00.000Z");
    const ids = createMaintenanceTodos(db, A, "2025-11-03T09:00:00.000Z");
    expect(ids).toHaveLength(3);
  });

  it("AC-5.2 weekly cap: a backup to-do created Sat Nov 1 (ISO week 44) does not count against Mon Nov 3 (week 45)", () => {
    const db = promoDb();
    seedMaint(db, "2025-W45:legacy-backup", "2025-11-01T12:00:00.000Z");
    const ids = createMaintenanceTodos(db, A, "2025-11-03T09:00:00.000Z");
    // clean-old, unsubscribe-top and review-calendar are all eligible and the cap is per ISO week of created_at
    expect(ids).toHaveLength(3);
  });

  it("AC-5.2 weekly cap: todos created Tue Oct 28 and Sat Nov 1 (same ISO week, across the month boundary) count together", () => {
    const db = promoDb();
    seedMaint(db, "2025-W43:legacy-a", "2025-10-28T12:00:00.000Z"); // labels say week 43, created in week 44
    seedMaint(db, "2025-W43:legacy-b", "2025-10-28T13:00:00.000Z");
    const first = createMaintenanceTodos(db, A, "2025-11-01T09:00:00.000Z");
    expect(first).toHaveLength(1); // the third of the week
    setCreated(db, first[0], "2025-11-01T09:00:00.000Z"); // created_at is under test control, not the wall clock
    expect(createMaintenanceTodos(db, A, "2025-11-02T09:00:00.000Z")).toHaveLength(0); // cap reached for the week
    expect(maint(db)).toHaveLength(3);
  });
});
