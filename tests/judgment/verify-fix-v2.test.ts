import { describe, expect, it } from "vitest";
import { getSessionsWithTodos, getTodayView } from "@/lib/todos";
import { upsertSourceTodo } from "@/lib/todos/store";
import { A, setupDb } from "../fixtures/judgment/fake-run";

function seed() {
  const db = setupDb();
  const ins = db.prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source,category) VALUES(?,?,?,?,?,'planned',0,'deterministic',?)`);
  const cats = ["task", "project", "routine", "free", "fixed", "soft"];
  cats.forEach((c, i) => ins.run(`s-${c}`, A, `Block ${c}`, `2026-02-03T${String(15 + i).padStart(2, "0")}:00:00Z`, `2026-02-03T${String(15 + i).padStart(2, "0")}:30:00Z`, c));
  upsertSourceTodo(db, A, { source: "canvas", sourceRef: "cv", title: "Loose todo", });
  db.prepare("UPDATE todos SET created_at=? WHERE user_id=? AND source_ref=?").run("2026-02-03T15:00:00Z", A, "cv");
  return db;
}

describe("V2 the sessions-and-to-dos list shows only task/project sessions plus Anytime today", () => {
  it("V2 getSessionsWithTodos lists task and project sessions and the Anytime group only", () => {
    const titles = getSessionsWithTodos(seed(), A, "2026-02-03").map((s) => s.title);
    expect(titles).toContain("Block task");
    expect(titles).toContain("Block project");
    for (const c of ["routine", "free"]) expect(titles, c).toContain(`Block ${c}`); // labelled day blocks are listed too (app-only)
    for (const c of ["fixed", "soft"]) expect(titles, c).not.toContain(`Block ${c}`);
  });

  it("V2 the /todo today view groups follow the same rule", () => {
    const view = getTodayView(seed(), A, new Date("2026-02-03T17:00:00Z"));
    const titles = view.groups.map((g) => g.title);
    expect(titles).toContain("Block task");
    expect(titles).toContain("Block project");
    for (const c of ["routine", "free", "fixed", "soft"]) expect(titles, c).not.toContain(`Block ${c}`);
    expect(titles).toContain("Anytime today");
  });
});
