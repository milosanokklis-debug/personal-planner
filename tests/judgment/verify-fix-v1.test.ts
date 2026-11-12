import { afterEach, describe, expect, it, vi } from "vitest";
import { addUser, seedWeek } from "../fixtures/judgment/week";
import { A, EMPTY, runAt, setupDb, useFakeCli } from "../fixtures/judgment/fake-run";
import { EXTRACTION } from "../fixtures/judgment/week";

vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));
void addUser; void EMPTY;
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });
type Row = Record<string, unknown>;

describe("V1 fixed/soft blocks are placement inputs, never stored sessions", () => {
  it("V1 a run over the mixed week stores no fixed or soft planned_sessions", async () => {
    useFakeCli(EXTRACTION);
    const db = setupDb();
    seedWeek(db, A);
    expect((await runAt(db, new Date("2026-02-02T09:00:00.000Z"))).status).toBe("ok");
    const rows = db.prepare("SELECT title, category FROM planned_sessions WHERE user_id=?").all(A) as Row[];
    expect(rows.filter((r) => r.category === "fixed" || r.category === "soft")).toEqual([]);
    for (const t of ["CS 101 Lecture", "Bean Co shift", "Chem midterm exam", "Project sync"]) expect(rows.map((r) => r.title)).not.toContain(t);
    const cats = new Set(rows.map((r) => r.category));
    for (const c of cats) expect(["routine", "task", "project", "free"]).toContain(c);
  });

  it("V1 the weekly copy does not duplicate event-derived blocks into next week", async () => {
    useFakeCli(EXTRACTION);
    const db = setupDb();
    seedWeek(db, A);
    await runAt(db, new Date("2026-02-02T09:00:00.000Z"));
    const r = await runAt(db, new Date("2026-02-08T23:30:00.000Z")); // Sunday 18:30 ET: weekly build for the next week
    expect(r.status).toBe("ok");
    const next = db.prepare(`SELECT title FROM planned_sessions WHERE user_id=? AND "start" >= '2026-02-09T00:00:00Z' AND category IN ('fixed','soft')`).all(A);
    expect(next).toEqual([]);
    const phantom = db.prepare(`SELECT title FROM planned_sessions WHERE user_id=? AND "start" >= '2026-02-09T00:00:00Z' AND title IN ('CS 101 Lecture','Bean Co shift','Chem midterm exam')`).all(A);
    expect(phantom).toEqual([]);
  });
});
