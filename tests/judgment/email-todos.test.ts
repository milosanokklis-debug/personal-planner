import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { createEmailTodos } from "@/lib/todos/email";
import { upsertSourceTodo } from "@/lib/todos/store";
import { CANVAS_DUP_TASK, EMAILS, EMAIL_TASKS, addAccount, addEmail, addEvent, addUser, emailTask } from "../fixtures/judgment/week";

const A = "u-a";
const B = "u-b";
type Todo = { id: string; title: string; source: string; source_ref: string | null; due_at: string | null; link_url: string | null; priority: number | null; explainer: string | null; area: string | null };
function setup() {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  addUser(db, B);
  const acc = addAccount(db, A);
  for (const e of EMAILS) addEmail(db, A, acc, e);
  return db;
}
const todos = (db: ReturnType<typeof setup>, userId = A) =>
  db.prepare("SELECT * FROM todos WHERE user_id=? AND source IN ('email','canvas') ORDER BY title").all(userId) as Todo[];
const byRef = (rows: Todo[], ref: string) => rows.find((t) => t.source_ref === ref);

describe("AC-4.4 email to-dos from extractor tasks", () => {
  it("AC-4.4 creates the expected to-dos with Gmail link, due date and priority", () => {
    const db = setup();
    const ids = createEmailTodos(db, A, EMAIL_TASKS);
    const rows = todos(db);
    expect(ids).toHaveLength(6);
    for (const ref of ["em-reply", "em-form", "em-fee", "em-prof", "em-schol", "em-appt"]) {
      const t = byRef(rows, ref);
      expect(t, ref).toBeDefined();
      expect(t?.source).toBe("email");
      expect(t?.link_url, ref).toBe(`https://mail.google.com/mail/u/0/#inbox/${ref}`);
    }
    expect(byRef(rows, "em-prof")).toMatchObject({ due_at: "2026-02-09T23:59:00Z", priority: 3, area: "school" });
    expect(byRef(rows, "em-appt")?.due_at).toBeNull();
  });
  it("AC-4.4 explainer is kept only for priority >= 2", () => {
    const db = setup();
    createEmailTodos(db, A, EMAIL_TASKS);
    const rows = todos(db);
    expect(byRef(rows, "em-fee")?.explainer).toBe("Late fees apply after the 12th.");
    expect(byRef(rows, "em-form")?.explainer).toBeNull();
    expect(byRef(rows, "em-appt")?.explainer).toBeNull();
  });
  it("AC-4.4 promotions and newsletters produce no to-do", () => {
    const db = setup();
    createEmailTodos(db, A, EMAIL_TASKS);
    const rows = todos(db);
    expect(rows.length).toBeGreaterThan(0);
    expect(byRef(rows, "em-promo")).toBeUndefined();
    expect(byRef(rows, "em-news")).toBeUndefined();
  });
  it("AC-4.4 a second run creates no duplicates", () => {
    const db = setup();
    createEmailTodos(db, A, EMAIL_TASKS);
    const n = todos(db).length;
    expect(n).toBe(6);
    expect(createEmailTodos(db, A, EMAIL_TASKS)).toHaveLength(0);
    expect(todos(db)).toHaveLength(n);
  });
  it("AC-4.4 control: with no Canvas assignment or todo, the Canvas-reminder email IS created", () => {
    const db = setup();
    expect(createEmailTodos(db, A, [CANVAS_DUP_TASK])).toHaveLength(1);
    expect(byRef(todos(db), "em-canvasdup")).toMatchObject({ source: "email", title: "ENGL 201 Essay 2" });
  });
  it("AC-4.4 an email about a Canvas assignment already present is not duplicated", () => {
    const db = setup();
    const id = addEvent(db, A, { key: "essay2", title: "ENGL 201 Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: id, title: "ENGL 201 Essay 2", dueAt: "2026-02-06T23:59:00Z" });
    expect(createEmailTodos(db, A, [...EMAIL_TASKS, CANVAS_DUP_TASK])).toHaveLength(6);
    expect(byRef(todos(db), "em-canvasdup")).toBeUndefined();
    expect(todos(db).filter((t) => /essay 2/i.test(t.title))).toHaveLength(1);
  });
  it("AC-4.4 a Canvas assignment event without a todo does not suppress the email to-do", () => {
    const db = setup();
    addEvent(db, A, { key: "essay2", title: "ENGL 201 Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    expect(createEmailTodos(db, A, [CANVAS_DUP_TASK])).toHaveLength(1);
    expect(byRef(todos(db), "em-canvasdup")).toBeDefined();
  });
  it("AC-4.4 same title but a different due date is created, not deduped", () => {
    const db = setup();
    upsertSourceTodo(db, A, { source: "manual", sourceRef: null, title: "Submit housing form", dueAt: "2026-02-11T17:00:00Z" });
    expect(createEmailTodos(db, A, EMAIL_TASKS)).toHaveLength(6);
    expect(byRef(todos(db), "em-form")?.due_at).toBe("2026-02-10T17:00:00Z");
  });
  it("AC-4.4 link_url is read from the email row, not derived from the ref", () => {
    const db = setup();
    const link = "https://mail.google.com/mail/u/1/#all/thread-abc123";
    const acc = `acc-${A}`;
    addEmail(db, A, acc, { key: "linked", sender: "dean@uni.test", subject: "Sign the waiver", link });
    expect(createEmailTodos(db, A, [emailTask("em-linked", "Sign the waiver", "2026-02-12T17:00:00Z", 1)])).toHaveLength(1);
    expect(byRef(todos(db), "em-linked")?.link_url).toBe(link);
  });
  it("AC-4.4 an existing todo with the same normalised title and due date is not duplicated", () => {
    const db = setup();
    upsertSourceTodo(db, A, { source: "manual", sourceRef: null, title: "  submit HOUSING form ", dueAt: "2026-02-10T17:00:00Z" });
    expect(createEmailTodos(db, A, EMAIL_TASKS)).toHaveLength(5);
    expect(byRef(todos(db), "em-form")).toBeUndefined();
  });
  it("AC-4.4 to-dos are per user", () => {
    const db = setup();
    createEmailTodos(db, A, EMAIL_TASKS);
    expect(todos(db, A)).toHaveLength(6);
    expect(todos(db, B)).toHaveLength(0);
  });
});

describe("AC-4.4 regex fallback", () => {
  it("AC-4.4 without extractor tasks, uses email_items.extracted candidates, skipping promos and canvas duplicates", () => {
    const db = setup();
    const id = addEvent(db, A, { key: "essay2", title: "ENGL 201 Essay 2", start: "2026-02-06T23:59:00Z", kind: "assignment" });
    upsertSourceTodo(db, A, { source: "canvas", sourceRef: id, title: "ENGL 201 Essay 2", dueAt: "2026-02-06T23:59:00Z" });
    const ids = createEmailTodos(db, A);
    const rows = todos(db).filter((t) => t.source === "email");
    expect(ids).toHaveLength(5);
    expect(rows.map((t) => t.title).sort()).toEqual(
      ["Dentist appointment", "Pay lab fee", "Reading response 3", "Submit housing form", "Upload scholarship transcript"],
    );
    expect(byRef(rows, "em-fee")?.due_at).toBe("2026-02-12T17:00:00Z");
    expect(byRef(rows, "em-fee")?.link_url).toContain("em-fee");
    expect(createEmailTodos(db, A)).toHaveLength(0);
  });
});
