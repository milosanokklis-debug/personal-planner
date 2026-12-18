import { describe, expect, it } from "vitest";
import { migrate, openDb, type Db } from "@/lib/db";
import { addTask, completeTask, listTasks, rescheduleTask } from "@/lib/life/tasks";
import { createTodo, validateTodoInput } from "@/lib/todos";

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const id of ["u-a", "u-b"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(id, `g-${id}`, `${id}@x.test`);
  return db;
}
function todo(db: Db, userId: string, id: string, title: string, o: { due?: string; priority?: number; done_at?: string; carried_from?: string } = {}) {
  db.prepare("INSERT INTO todos(id,user_id,title,due,priority,done_at,carried_from) VALUES(?,?,?,?,?,?,?)")
    .run(id, userId, title, o.due ?? null, o.priority ?? null, o.done_at ?? null, o.carried_from ?? null);
}
const row = (db: Db, id: string) => db.prepare("SELECT * FROM todos WHERE id=?").get(id) as Record<string, unknown>;
const today = "2026-02-04";

describe("listTasks", () => {
  it("returns only the user's tasks: overdue, today, later, undated, then done", () => {
    const db = setup();
    todo(db, "u-a", "t1", "Undated");
    todo(db, "u-a", "t2", "Later", { due: "2026-02-10" });
    todo(db, "u-a", "t3", "Done one", { due: "2026-02-01", done_at: "2026-02-03T10:00:00.000Z" });
    todo(db, "u-a", "t4", "Today low", { due: today, priority: 0 });
    todo(db, "u-a", "t5", "Today high", { due: today, priority: 3 });
    todo(db, "u-a", "t6", "Overdue", { due: "2026-02-01" });
    todo(db, "u-b", "t7", "Not mine", { due: today });

    const tasks = listTasks(db, "u-a", { today });
    expect(tasks.map((t) => t.title)).toEqual(["Overdue", "Today high", "Today low", "Later", "Undated", "Done one"]);
    expect(tasks.find((t) => t.id === "t3")).toMatchObject({ done: true, due: "2026-02-01" });
    expect(tasks.find((t) => t.id === "t5")).toMatchObject({ done: false, due: today, priority: 3 });
  });

  it("hides an open original that has a carried copy, keeping the copy", () => {
    const db = setup();
    todo(db, "u-a", "orig", "Essay", { due: "2026-02-01" });
    todo(db, "u-a", "copy", "Essay", { due: today, carried_from: "orig" });
    expect(listTasks(db, "u-a", { today }).map((t) => t.id)).toEqual(["copy"]);
  });

  it("returns an empty list for a user with no todos", () => {
    expect(listTasks(setup(), "u-a", { today })).toEqual([]);
  });
});

describe("addTask", () => {
  it("trims the title and stores due and due_at like createTodo", () => {
    const db = setup();
    expect(addTask(db, "u-a", { title: "  Buy milk  ", due: today })).toEqual({ ok: true });
    const [t] = listTasks(db, "u-a", { today });
    expect(t).toMatchObject({ title: "Buy milk", due: today, done: false });
    const ref = createTodo(db, "u-b", (validateTodoInput({ title: "ref", due: today }) as { ok: true; value: never }).value)!;
    expect(row(db, t.id).due_at).toBe(ref.due_at);
  });

  it("rejects an empty or over-200-character title and a bad date", () => {
    const db = setup();
    expect(addTask(db, "u-a", { title: "   " })).toMatchObject({ ok: false });
    expect(addTask(db, "u-a", { title: "x".repeat(201) })).toMatchObject({ ok: false });
    expect(addTask(db, "u-a", { title: "ok", due: "2026-02-31" })).toMatchObject({ ok: false });
    expect(listTasks(db, "u-a", { today })).toEqual([]);
    expect(addTask(db, "u-a", { title: "x".repeat(200) })).toEqual({ ok: true });
  });
});

describe("completeTask", () => {
  it("sets and clears done_at", () => {
    const db = setup();
    todo(db, "u-a", "t1", "Task");
    expect(completeTask(db, "u-a", "t1", true)).toEqual({ ok: true });
    expect(row(db, "t1").done_at).toEqual(expect.any(String));
    expect(completeTask(db, "u-a", "t1", false)).toEqual({ ok: true });
    expect(row(db, "t1").done_at).toBeNull();
  });

  it("returns not-found for another user's task and leaves it unchanged", () => {
    const db = setup();
    todo(db, "u-b", "t1", "Theirs");
    expect(completeTask(db, "u-a", "t1", true)).toEqual({ ok: false, error: "Task not found" });
    expect(row(db, "t1").done_at).toBeNull();
  });
});

describe("rescheduleTask", () => {
  it("sets due and due_at with the createTodo rule, and clears both", () => {
    const db = setup();
    todo(db, "u-a", "t1", "Task", { due: today });
    expect(rescheduleTask(db, "u-a", "t1", "2026-07-15")).toEqual({ ok: true });
    const ref = createTodo(db, "u-b", (validateTodoInput({ title: "ref", due: "2026-07-15" }) as { ok: true; value: never }).value)!;
    expect(row(db, "t1")).toMatchObject({ due: "2026-07-15", due_at: ref.due_at });
    expect(ref.due_at).toBe("2026-07-16T03:59:00.000Z");
    expect(rescheduleTask(db, "u-a", "t1", null)).toEqual({ ok: true });
    expect(row(db, "t1")).toMatchObject({ due: null, due_at: null });
  });

  it("rejects an impossible date and leaves the task unchanged", () => {
    const db = setup();
    todo(db, "u-a", "t1", "Task", { due: today });
    expect(rescheduleTask(db, "u-a", "t1", "2026-02-31")).toMatchObject({ ok: false });
    expect(rescheduleTask(db, "u-a", "t1", "tomorrow")).toMatchObject({ ok: false });
    expect(row(db, "t1").due).toBe(today);
  });

  it("returns not-found for another user's task and leaves it unchanged", () => {
    const db = setup();
    todo(db, "u-b", "t1", "Theirs", { due: today });
    expect(rescheduleTask(db, "u-a", "t1", "2026-03-01")).toEqual({ ok: false, error: "Task not found" });
    expect(row(db, "t1").due).toBe(today);
  });
});
