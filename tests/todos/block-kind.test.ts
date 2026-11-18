// Interface pinned here: todos.block_kind (migration wizard-0002-todo-kind.sql); planner inputs use `block_kind ?? area` as the task kind
// for matchBlocks. Chip text is the existing blockTitle (merge.ts): "Homework: A, B (+1 more)" for school, "Task: ..." otherwise;
// the stored planned_sessions.title and items are asserted here, no new export.
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { EMPTY, useFakeCli } from "../fixtures/judgment/fake-run";
import { addUser, seedWizardDone } from "../fixtures/judgment/week";

vi.mock("@/lib/integrations", () => ({ runSync: async () => ({ status: "skipped" }), writePlannedSessions: async () => ({ errors: [] }) }));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));

const NOW = new Date("2026-02-02T09:00:00.000Z");
const A = "u-a";
const saved = { ...process.env };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); process.env = { ...saved }; });

type S = { title: string; start: string; items: string | null };
function setup() {
  const db = openDb(":memory:"); migrate(db); addUser(db, A); seedWizardDone(db, A);
  db.prepare("DELETE FROM task_blocks WHERE user_id=?").run(A);
  const ins = db.prepare("INSERT INTO task_blocks(id,user_id,kind,label,days,start_min,end_min,max_block_min,sources) VALUES(?,?,?,?,?,?,?,?,?)");
  ins.run("tb-s", A, "school", "school", "[0,1,2,3,4,5,6]", 0, 600, 90, "[]");
  ins.run("tb-w", A, "work", "work", "[0,1,2,3,4,5,6]", 780, 1440, 90, "[]");
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  expect((db.prepare("PRAGMA table_info(todos)").all() as { name: string }[]).map((c) => c.name), "todos.block_kind column missing").toContain("block_kind");
  return db;
}
const todo = (db: ReturnType<typeof openDb>, id: string, title: string, area: string | null, kind: string | null, est = 60) =>
  db.prepare("INSERT INTO todos(id,user_id,title,source,area,block_kind,estimate_min,due_at) VALUES(?,?,?,?,?,?,?,?)")
    .run(id, A, title, "manual", area, kind, est, "2026-02-06T17:00:00Z");
const fakeCli = useFakeCli; // not a React hook; alias avoids rules-of-hooks
const runPlan = async (db: ReturnType<typeof openDb>) => {
  fakeCli(EMPTY);
  await runPlanner({ id: A, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
  return db.prepare("SELECT title, \"start\", items FROM planned_sessions WHERE user_id=? AND items IS NOT NULL").all(A) as S[];
};
const names = (r: S) => (JSON.parse(r.items ?? "[]") as { title: string }[]).map((i) => i.title);
const localMin = (iso: string) => { // minutes since local midnight in the user's zone
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date(iso));
  return Number(p.find((x) => x.type === "hour")!.value) * 60 + Number(p.find((x) => x.type === "minute")!.value);
};

describe("AC-4.2 to-dos carry block_kind", () => {
  it("AC-4.2 todos table has a block_kind column", () => {
    expect((setup().prepare("PRAGMA table_info(todos)").all() as { name: string }[]).map((c) => c.name)).toContain("block_kind");
  });
  it("AC-4.2 block_kind work lands in the work window (780-1440), not school's (0-600)", async () => {
    const db = setup();
    todo(db, "t1", "Quarterly report", null, "work");
    const rows = await runPlan(db);
    const r = rows.find((x) => names(x).includes("Quarterly report"));
    expect(r, "Quarterly report not in any block").toBeDefined();
    expect(localMin(r!.start)).toBeGreaterThanOrEqual(780);
  });
  it("AC-4.2 block_kind wins over area", async () => {
    const db = setup();
    todo(db, "t1", "Quarterly report", "school", "work");
    todo(db, "t2", "Lab write-up", "work", "school");
    const rows = await runPlan(db);
    const at = (n: string) => localMin(rows.find((x) => names(x).includes(n))!.start);
    expect(at("Quarterly report")).toBeGreaterThanOrEqual(780);
    expect(at("Lab write-up")).toBeLessThan(600);
  });
  it("AC-4.2 stored title is 'Homework: ' + up to 3 names + (+N more) for >3 to-dos", async () => {
    const db = setup();
    for (const [i, n] of ["A", "B", "C", "D", "E"].entries()) todo(db, `t${i}`, n, null, "school", 15);
    const rows = (await runPlan(db)).filter((r) => names(r).length > 3);
    expect(rows.length, "expected one merged block of 5").toBe(1);
    expect(rows[0].title).toMatch(/^Homework: [A-E], [A-E], [A-E] \(\+2 more\)$/);
    const two = setup(); todo(two, "x", "A", null, "school", 15); todo(two, "y", "B", null, "school", 15);
    expect((await runPlan(two)).map((r) => r.title)).toContain("Homework: A, B");
  });
});
