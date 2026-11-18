import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { runPlanner } from "@/lib/planner";
import { createEmailTodos } from "@/lib/todos/email";
import { EMPTY, useFakeCli } from "../fixtures/judgment/fake-run";
import { addAccount, addEmail, addUser, emailTask, seedWizardDone } from "../fixtures/judgment/week";

vi.mock("@/lib/integrations", () => ({
  runSync: async () => ({ status: "skipped" }),
  writePlannedSessions: async () => ({ errors: [] }),
}));
vi.mock("@/lib/integrations/google/gmail", () => new Proxy({}, { get: () => () => undefined }));

const NOW = new Date("2026-02-02T09:00:00.000Z"); // Monday
const A = "u-a";
const saved = { ...process.env };
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); process.env = { ...saved }; });

type Db = ReturnType<typeof openDb>;
function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  addUser(db, A);
  seedWizardDone(db, A);
  db.prepare("INSERT INTO user_settings(id,user_id,timezone,prefs) VALUES(?,?,?,?)").run(randomUUID(), A, "America/New_York", "{}");
  return db;
}
const insertTodo = (db: Db, id: string, ref: string, status: string) =>
  db.prepare("INSERT INTO todos(id,user_id,title,source,source_ref,done_at) VALUES(?,?,?,?,?,?)").run(id, A, `Maint ${id}`, "maintenance", ref, status === "done" ? NOW.toISOString() : null);

describe("AC-2.1 planner no longer creates maintenance todos", () => {
  it("AC-2.1 bulk-sender mail produces no source=maintenance todo after a planner run", async () => {
    useFakeCli(EMPTY);
    const db = setup();
    const acc = addAccount(db, A, "me@gmail.test");
    for (let i = 0; i < 4; i++) addEmail(db, A, acc, { key: `d${i}`, sender: "deals@shop.test", subject: "Big sale", snippet: "unsubscribe here", received: `2025-12-0${1 + i}T00:00:00Z` });
    const res = await runPlanner({ id: A, email: "a@x.test" }, { runId: randomUUID(), trigger: "manual" as const, now: NOW, db });
    expect(res.status).toBe("ok");
    expect(db.prepare("SELECT title FROM todos WHERE user_id=? AND source='maintenance'").all(A)).toEqual([]);
  });
});

describe("AC-2.2 cleanup migration", () => {
  it("AC-2.2 migrations delete undone maintenance todos and keep done ones", () => {
    const db = setup();
    insertTodo(db, "t-open", "2026-W06:clean-old", "open");
    insertTodo(db, "t-done", "2026-W06:unsubscribe-top", "done");
    insertTodo(db, "t-other", "em-1", "open");
    db.prepare("UPDATE todos SET source='email' WHERE id='t-other'").run();
    // Re-arm any migration added after this baseline so migrate() applies it to the seeded rows.
    const baseline = ["auth-0001-drop-2fa.sql", "core-0001-init.sql", "docs-0001-documents.sql", "goals-0001-streak-unique.sql", "judgment-0001-judgment.sql",
      "judgment-0002-question-item-hash.sql", "judgment-0003-email-judged-at.sql", "onboarding-0001-profile.sql", "planner-0001-init.sql", "planner-0002-assistant-chat.sql", "sync-0001-sync.sql", "planner-blocks-0001.sql", "wizard-0002-todo-kind.sql"];
    db.prepare(`DELETE FROM _migrations WHERE name NOT IN (${baseline.map(() => "?").join(",")})`).run(...baseline);
    migrate(db);
    const ids = (db.prepare("SELECT id FROM todos WHERE user_id=? ORDER BY id").all(A) as { id: string }[]).map((r) => r.id);
    expect(ids).toEqual(["t-done", "t-other"]);
    const applied = (db.prepare("SELECT name FROM _migrations").all() as { name: string }[]).map((r) => r.name);
    expect(applied.length).toBeGreaterThan(baseline.length);
  });
});

describe("AC-2.3 generic housekeeping tasks are skipped", () => {
  const generic = ["Unsubscribe from newsletters", "Clean out inbox", "Clean inbox", "Clean up email", "Declutter email", "Declutter inbox", "Organise files", "Organize files", "Back up files", "Review calendar"];
  it.each(generic)("AC-2.3 skips extractor task %j", (title) => {
    const db = setup();
    expect(createEmailTodos(db, A, [emailTask("em-x", title, null, 1)])).toEqual([]);
    expect(db.prepare("SELECT 1 FROM todos WHERE user_id=?").all(A)).toEqual([]);
  });
  it("AC-2.3 creates 'Submit CS 301 lab 4'", () => {
    const db = setup();
    expect(createEmailTodos(db, A, [emailTask("em-y", "Submit CS 301 lab 4", null, 1)])).toHaveLength(1);
  });
  it.each(["Read chapter 5 files section", "Prepare calendar app demo", "Email Prof. Lee about lab 4"])("AC-2.3 creates real task %j", (title) => {
    const db = setup();
    expect(createEmailTodos(db, A, [emailTask("em-z", title, null, 1)])).toHaveLength(1);
  });
});

describe("AC-2.4 extractor instructions", () => {
  const text = readFileSync(join(process.cwd(), "src/lib/agent/instructions/extractor.md"), "utf8");
  it("AC-2.4 forbids generic housekeeping tasks", () => {
    expect(text).toMatch(/(never|do not|don't|must not|no)\b[^.]*housekeeping|housekeeping[^.]*(forbidden|not allowed|never)/i);
  });
  it("AC-2.4 requires every task to name a specific assignment or deliverable", () => {
    expect(text).toMatch(/(every|each) task[^.]*(specific|assignment|deliverable)/i);
  });
});
