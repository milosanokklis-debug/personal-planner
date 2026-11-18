import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addDocument, createExtraction, listReview, upsertGrant } from "@/lib/documents/store";
import { decide } from "@/lib/documents/review";
import { buildPlanFrame } from "@/lib/planner/inputs";
import { loadSettings } from "@/lib/planner/context";
import { localDate } from "@/lib/planner/slots";

type Db = ReturnType<typeof openDb>;
type Row = Record<string, unknown>;
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = new Date("2026-03-10T12:00:00.000Z");
const U = "u-1";
const TZ = "America/New_York";
const URL_ = "https://docs.google.com/document/d/f1";

let db: Db;
let docId: string;
const all = (sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Row[];

beforeEach(() => {
  db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(U, "g", "u@x.test", "N", "p", T0, T0);
  db.prepare("INSERT INTO wizard_progress(user_id,current_step,status,steps_done) VALUES(?,5,'completed','[1,2,3,4,5]')").run(U); // finished setup wizard: plan everything
  db.prepare("INSERT INTO user_settings(id,user_id,timezone) VALUES('s1',?,?)").run(U, TZ);
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('acc',?,'google','x',?,?)").run(U, T0, T0);
  const g = upsertGrant(db, U, { linkedAccountId: "acc", scopes: "s", accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
  docId = addDocument(db, U, { grantId: g.id, fileId: "f1", title: "Syllabus", webUrl: URL_ }).id;
});

const extract = (items: { key: string; kind: string; payload: unknown; change?: string }[]) => {
  createExtraction(db, U, docId, { modified_time: T0, content_hash: "h", status: "ready", items: items.map((i) => ({ change: "new", ...i })) as never });
  return listReview(db, U, docId);
};
const acceptAll = (items: { id: string }[]) => decide(db, U, docId, items.map((i) => ({ itemId: i.id, action: "accept" as const })));
const frame = () => buildPlanFrame(db, U, { now: NOW, boundaries: loadSettings(db, U), windowEnd: NOW.getTime() + 7 * 86400000 });
const linked = (key: string) => all("SELECT target_kind, target_id FROM doc_items WHERE document_id=? AND key=? AND status='accepted' ORDER BY decided_at DESC, rowid DESC LIMIT 1", docId, key);
const todoItem = (title = "Submit lab report", due = "2026-03-20") => ({ key: "t1", kind: "todo", payload: { title, due } });
const scholarship = { key: "s1", kind: "scholarship", payload: { title: "Merit Award", deadline: "2026-06-01", requirements: [], milestones: [{ title: "Draft essay", due: "2026-04-01" }, { title: "Ask referee", due: "2026-04-15" }] } };
const commitment = { key: "c1", kind: "commitment", payload: { title: "Gym", frequency: "3x/week", duration_min: 45 } };

describe("AC-7.3 accepted document items map onto planner inputs", () => {
  it("AC-7.3 a doc todo is a todo row with source_ref <documentId>:<key>, link_url, estimate 60 and end-of-day due_at in the user timezone", () => {
    acceptAll(extract([todoItem()]));
    const rows = all("SELECT * FROM todos WHERE user_id=?", U);
    expect(rows).toHaveLength(1);
    const t = rows[0];
    expect(["docs", "agent"]).toContain(t.source);
    expect(t.source_ref).toBe(`${docId}:t1`);
    expect(t.link_url).toBe(URL_);
    expect(t.estimate_min).toBe(60);
    const ms = Date.parse(t.due_at as string);
    expect(localDate(ms, TZ)).toBe("2026-03-20");
    expect(localDate(ms + 2 * 60_000, TZ)).toBe("2026-03-21");
  });

  it("AC-7.3 the planner frame carries the doc todo as a task with its deadline", () => {
    acceptAll(extract([todoItem()]));
    const id = (all("SELECT id FROM todos WHERE user_id=?", U)[0] as { id: string }).id;
    const task = frame().input.tasks.find((t) => t.ref === id);
    expect(task).toBeDefined();
    expect(task!.title).toBe("Submit lab report");
    expect(task!.estimateMin).toBe(60);
    expect(localDate(Date.parse(task!.deadline), TZ)).toBe("2026-03-20");
  });

  it("AC-7.3 a scholarship is a project in the planner frame and a commitment is a goal with its frequency", () => {
    acceptAll(extract([scholarship, commitment]));
    const goals = all("SELECT id, title, frequency, deadline FROM goals WHERE user_id=? AND active=1", U);
    const s = goals.find((g) => g.title === "Merit Award")!;
    const c = goals.find((g) => g.title === "Gym")!;
    expect(c.frequency).toBe("3x/week");
    const input = frame().input;
    expect(input.projects.some((p) => p.ref === `goal:${s.id}` && p.title === "Merit Award")).toBe(true);
  });

  it("AC-7.3 re-accepting a changed item updates the todo in place (no duplicate rows, same id and source_ref)", () => {
    acceptAll(extract([todoItem()]));
    const before = all("SELECT id, source_ref FROM todos WHERE user_id=?", U);
    acceptAll(extract([{ ...todoItem("Submit lab report v2", "2026-03-25"), change: "changed" }]));
    const after = all("SELECT id, source_ref, title, due_at FROM todos WHERE user_id=?", U);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(after[0].source_ref).toBe(`${docId}:t1`);
    expect(after[0].title).toBe("Submit lab report v2");
    expect(localDate(Date.parse(after[0].due_at as string), TZ)).toBe("2026-03-25");
  });

  it("AC-7.3 goal, scholarship and commitment each yield one goal row, linked from their accepted doc_items", () => {
    acceptAll(extract([scholarship, commitment, { key: "g1", kind: "goal", payload: { title: "Run a 10k", goal_kind: "gym" } }]));
    for (const [key, title] of [["s1", "Merit Award"], ["c1", "Gym"], ["g1", "Run a 10k"]]) {
      const goals = all("SELECT id FROM goals WHERE user_id=? AND title=?", U, title);
      expect(goals).toHaveLength(1);
      expect(linked(key)).toEqual([{ target_kind: "goal", target_id: goals[0].id }]);
    }
  });

  it("AC-7.3 scholarship milestones are todos with source_ref <documentId>:<key>:<n> and end-of-day due_at", () => {
    acceptAll(extract([scholarship]));
    const rows = all("SELECT title, source_ref, due_at FROM todos WHERE user_id=? ORDER BY source_ref", U);
    expect(rows.map((r) => r.source_ref)).toEqual([`${docId}:s1:0`, `${docId}:s1:1`]);
    const ms = Date.parse(rows[0].due_at as string);
    expect(localDate(ms, TZ)).toBe("2026-04-01");
    expect(localDate(ms + 2 * 60_000, TZ)).toBe("2026-04-02");
  });

  it("AC-7.3 re-accepting a changed scholarship updates in place: one goal, no duplicate milestone todos", () => {
    acceptAll(extract([scholarship]));
    const g0 = all("SELECT id FROM goals WHERE user_id=? AND title=?", U, "Merit Award");
    expect(g0).toHaveLength(1);
    const changed = { ...scholarship, change: "changed", payload: { ...scholarship.payload, deadline: "2026-06-15", milestones: [{ title: "Draft essay v2", due: "2026-04-03" }, { title: "Ask referee", due: "2026-04-15" }] } };
    acceptAll(extract([changed]));
    const goals = all("SELECT id, deadline FROM goals WHERE user_id=? AND title=?", U, "Merit Award");
    expect(goals).toHaveLength(1);
    expect(goals[0].id).toBe(g0[0].id);
    expect(String(goals[0].deadline)).toContain("2026-06-15");
    expect(linked("s1")).toEqual([{ target_kind: "goal", target_id: g0[0].id }]);
    const todos = all("SELECT title, source_ref FROM todos WHERE user_id=? ORDER BY source_ref", U);
    expect(todos.map((t) => t.source_ref)).toEqual([`${docId}:s1:0`, `${docId}:s1:1`]);
    expect(todos[0].title).toBe("Draft essay v2");
  });

  it("AC-7.3 re-accepting a changed commitment updates in place: one goal with the new frequency", () => {
    acceptAll(extract([commitment]));
    const g0 = all("SELECT id FROM goals WHERE user_id=? AND title=?", U, "Gym");
    expect(g0).toHaveLength(1);
    acceptAll(extract([{ ...commitment, change: "changed", payload: { ...commitment.payload, frequency: "4x/week" } }]));
    const goals = all("SELECT id, frequency FROM goals WHERE user_id=? AND title=?", U, "Gym");
    expect(goals).toHaveLength(1);
    expect(goals[0].id).toBe(g0[0].id);
    expect(goals[0].frequency).toBe("4x/week");
    expect(linked("c1")).toEqual([{ target_kind: "goal", target_id: g0[0].id }]);
  });

  it("AC-7.3 re-accepting a changed goal updates in place: one goal with the new title", () => {
    const g = { key: "g1", kind: "goal", payload: { title: "Run a 10k", goal_kind: "gym" } };
    acceptAll(extract([g]));
    const before = all("SELECT id FROM goals WHERE user_id=? AND title=?", U, "Run a 10k");
    expect(before).toHaveLength(1);
    acceptAll(extract([{ ...g, change: "changed", payload: { title: "Run a half marathon", goal_kind: "gym" } }]));
    expect(all("SELECT id FROM goals WHERE user_id=? AND title=?", U, "Run a 10k")).toHaveLength(0);
    const after = all("SELECT id FROM goals WHERE user_id=? AND title=?", U, "Run a half marathon");
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before[0].id);
    expect(linked("g1")).toEqual([{ target_kind: "goal", target_id: before[0].id }]);
  });
});
