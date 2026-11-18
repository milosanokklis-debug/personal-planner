import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { parseBoundaries } from "@/lib/planner/boundaries";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { place } from "@/lib/planner/place";
import { addAccount, addUser, seedWizardDone } from "../fixtures/judgment/week";

const A = "u-fix";
const NOW = new Date("2026-02-02T09:00:00.000Z");
function setup() {
  const db = openDb(":memory:"); migrate(db); addUser(db, A); addAccount(db, A); seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
const frame = (db: ReturnType<typeof setup>) => buildPlanFrame(db, A, { now: NOW, boundaries: parseBoundaries({}), windowEnd: NOW.getTime() + 2 * 86400000 }).input;

describe("estimate ratio is keyed by area", () => {
  it("a task whose kind is a block kind still gets its area's ratio", () => {
    const db = setup();
    const ins = db.prepare("INSERT INTO task_log(id,user_id,kind,estimate_min,actual_min) VALUES(?,?,?,?,?)");
    for (let i = 0; i < 3; i++) ins.run(randomUUID(), A, "school", 60, 120);
    db.prepare("INSERT INTO todos(id,user_id,title,source,area,block_kind,due_at,estimate_min) VALUES(?,?,?,?,?,?,?,?)")
      .run("t1", A, "Essay", "manual", "school", "homework", "2026-02-04T12:00:00Z", 60);
    const input = { ...frame(db), taskBlocks: [{ kind: "homework", days: [0, 1, 2, 3, 4, 5, 6], startMin: 0, endMin: 1440, maxBlockMin: 180 }] };
    expect(input.tasks.find((x) => x.ref === "t1")).toBeTruthy();
    expect(input.estimateRatios.school).toBe(2);
    // place() must apply it: kind != area
    const base = place({ ...input, estimateRatios: {} });
    const scaled = place(input);
    const mins = (r: ReturnType<typeof place>) => r.blocks.filter((b) => b.category === "task").reduce((s, b) => s + (Date.parse(b.end) - Date.parse(b.start)) / 60000, 0);
    expect(mins(base)).toBeGreaterThan(0);
    expect(mins(scaled)).toBeGreaterThan(mins(base));
  });
});
