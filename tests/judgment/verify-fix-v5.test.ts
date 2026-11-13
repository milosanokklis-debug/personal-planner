import { afterEach, describe, expect, it, vi } from "vitest";
import { EXTRACTION, seedWeek, addUser } from "../fixtures/judgment/week";
import { storeDefaultRoutines } from "../fixtures/judgment/routines";
import { A, runAt, setupDb, useFakeCli } from "../fixtures/judgment/fake-run";

const h = vi.hoisted(() => ({ write: vi.fn() }));
vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: (...a: unknown[]) => h.write(...a) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));
void addUser;
const saved = { ...process.env };
afterEach(() => { process.env = { ...saved }; });

describe("V5 only task and project blocks are pushed to Google Calendar", () => {
  it("V5 routine and free sessions stay in-app; the writer gets only task/project ones", async () => {
    useFakeCli(EXTRACTION);
    h.write.mockReset().mockResolvedValue({ errors: [] });
    const db = setupDb();
    seedWeek(db, A);
    storeDefaultRoutines(db, A);
    db.prepare(`INSERT INTO todos(id,user_id,title,source,source_ref,due_at,estimate_min) VALUES('t1',?,'Write report','canvas','cv1','2026-02-06T22:00:00Z',120)`).run(A);
    await runAt(db, new Date("2026-02-02T09:00:00.000Z"));
    const cats = new Map((db.prepare("SELECT id, category FROM planned_sessions WHERE user_id=?").all(A) as { id: string; category: string }[]).map((r) => [r.id, r.category]));
    expect([...cats.values()]).toEqual(expect.arrayContaining(["routine"])); // the run really made routine blocks
    const pushed = (h.write.mock.calls.flatMap((c) => c[1]) as { id: string }[]).map((s) => cats.get(s.id));
    expect(pushed.length).toBeGreaterThan(0);
    for (const c of pushed) expect(["task", "project"], String(c)).toContain(c);
  });
});
