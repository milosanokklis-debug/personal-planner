import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { applyPlacement } from "@/lib/planner/apply";
import type { SessionRow } from "@/lib/planner/inputs";
import type { PlacedBlock } from "@/lib/planner/place/types";
import { addUser } from "../fixtures/judgment/week";

// Red tests: mid-run conflicts in applyPlacement (a dropped task must take its trailing free block with it; a moved replaceable session must not be overlapped).
const A = "u-a";
const NOW = new Date("2026-02-02T09:00:00.000Z");
const D = (t: string) => `2026-02-03T${t}:00.000Z`;
type Row = Record<string, unknown>;

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  return db;
}
const rows = (db: ReturnType<typeof setup>) => db.prepare('SELECT * FROM planned_sessions WHERE user_id=? ORDER BY "start", id').all(A) as Row[];
const ins = (db: ReturnType<typeof setup>, id: string, title: string, start: string, end: string, source: string, updated = "2026-02-02T08:00:00.000Z") =>
  db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category,updated_at) VALUES(?,?,?,?,?,'planned',0,?, 'task',?)`).run(id, A, title, start, end, source, updated);
const input = (blocks: PlacedBlock[], existing: SessionRow[] = [], replaceable: SessionRow[] = []) => ({
  blocks, existing, replaceable, todoIds: new Set<string>(), now: NOW, tz: "America/New_York",
});
const task: PlacedBlock = { category: "task", title: "Paper task", start: D("16:00"), end: D("17:00"), ref: "t1" };
const free: PlacedBlock = { category: "free", title: "Free time", start: D("17:00"), end: D("17:15"), label: "recovery" };
const overlap = (a: Row, b: Row) => Date.parse(a.start as string) < Date.parse(b.end as string) && Date.parse(b.start as string) < Date.parse(a.end as string);

describe("applyPlacement mid-run conflicts", () => {
  it("AC-1 a user session exactly over a task block drops the task and its trailing free block", () => {
    const db = setup();
    ins(db, "user-mid", "Mid-run user", D("16:00"), D("17:00"), "user", "2026-02-02T09:00:30.000Z");
    const r = applyPlacement(db, A, input([task, free]));
    const det = rows(db).filter((s) => s.source === "deterministic");
    expect(det.map((s) => s.title), "neither task nor free block inserted").toEqual([]);
    expect(r.added).toBe(0);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it("AC-2 a replaceable session moved mid-run onto a plan block is kept and nothing overlaps it", () => {
    const db = setup();
    ins(db, "mine", "Planner block", D("10:00"), D("11:00"), "deterministic");
    const snap = db.prepare("SELECT s.*, NULL AS goal_kind FROM planned_sessions s WHERE id='mine'").get() as SessionRow;
    db.prepare(`UPDATE planned_sessions SET "start"=?, "end"=?, updated_at=? WHERE id='mine'`).run(D("16:00"), D("17:00"), "2026-02-02T09:00:30.000Z");
    const r = applyPlacement(db, A, input([task, free], [snap], [snap]));
    const all = rows(db);
    const moved = all.find((s) => s.id === "mine");
    expect(moved, "moved session kept").toBeDefined();
    expect(all.filter((s) => s.id !== "mine" && overlap(s, moved as Row)), "no block overlaps the moved session").toHaveLength(0);
    expect(r.warnings.length).toBeGreaterThan(0);
  });

  it("a free block not adjacent to a dropped task is still inserted", () => {
    const db = setup();
    ins(db, "user-mid", "Mid-run user", D("16:00"), D("17:00"), "user", "2026-02-02T09:00:30.000Z");
    const far: PlacedBlock = { category: "free", title: "Free time", start: D("19:00"), end: D("19:15"), label: "recovery" };
    applyPlacement(db, A, input([task, free, far]));
    const det = rows(db).filter((s) => s.source === "deterministic");
    expect(det.map((s) => s.start), "far free block inserted").toContain(far.start);
  });
});
