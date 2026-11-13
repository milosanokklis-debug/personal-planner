process.env.DATABASE_PATH = ":memory:";

import { beforeEach, describe, expect, it } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { applyActions } from "@/lib/agent/assistant/actions";
import { ASSISTANT_SYSTEM, assistantContext } from "@/lib/agent/assistant/chat";

const db = () => getDb();
const U = "u1";
const count = (t: string) => (db().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
const snap = (t: string) => JSON.stringify(db().prepare(`SELECT * FROM ${t} ORDER BY 1`).all());
const inDays = (n: number) => new Date(Date.now() + n * 864e5).toISOString().replace(/\.\d+Z$/, "Z");
const etDay = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date(Date.now() + n * 864e5));

beforeEach(() => {
  migrate(db());
  for (const t of ["questions", "todos", "planned_sessions", "user_profile", "memories", "users"]) db().prepare(`DELETE FROM ${t}`).run();
  db().prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db().prepare(`INSERT INTO planned_sessions(id,user_id,title,"start","end",status,locked,source) VALUES('S1',?,'Mine',?,?,'planned',0,'user')`).run(U, inDays(1), inDays(1.05));
  db().prepare("INSERT INTO todos(id,user_id,title) VALUES('T1',?,'Mine')").run(U);
  db().prepare("INSERT INTO questions(id,user_id,kind,ref_type,ref_id,prompt) VALUES('Q1',?,'event','event','ev1','Is it required?')").run(U);
  db().prepare("INSERT INTO memories(id,user_id,kind,content) VALUES('M1',?,'preference','Likes mornings')").run(U);
});

describe("assistant actions never touch memories", () => {
  const actions: [string, object][] = [
    ["add_fixed_commitment", { title: "Dentist", start: inDays(2), end: inDays(2.05) }],
    ["set_routine", { name: "lunch", window_start: "12:00", window_end: "13:30", duration_min: 30 }],
    ["clear_range", { date: etDay(5), from: "09:00", to: "10:30", reason: "Doctor" }],
    ["add_task", { title: "A" }],
    ["update_task", { id: "T1", title: "Renamed" }],
    ["lock_session", { id: "S1" }],
    ["unlock_session", { id: "S1" }],
  ];
  for (const [type, a] of actions)
    it(`AC-2.1 ${type} leaves memories unchanged`, () => {
      const before = snap("memories");
      const r = applyActions(db(), U, [{ type, ...a }]);
      expect(r.rejected).toEqual([]);
      expect(r.applied).toHaveLength(1);
      expect(snap("memories")).toBe(before);
      expect(count("memories")).toBe(1);
    });
});

describe("AC-2.2 add_task changes only todos", () => {
  it("AC-2.2 one todo added, nothing else", () => {
    const tables = ["planned_sessions", "user_profile", "questions"];
    const before = tables.map(snap);
    const todos = count("todos");
    const r = applyActions(db(), U, [{ type: "add_task", title: "A" }]);
    expect(r.applied).toHaveLength(1);
    expect(count("todos")).toBe(todos + 1);
    expect(tables.map(snap)).toEqual(before);
    const rows = db().prepare("SELECT id,title,user_id FROM todos").all() as { id: string; title: string; user_id: string }[];
    const added = rows.find((x) => x.title === "A");
    expect(added?.user_id).toBe(U);
    expect(rows.find((x) => x.id === "T1")).toEqual({ id: "T1", title: "Mine", user_id: U });
  });
});

describe("AC-2.3 context carries no memories", () => {
  it("AC-2.3 assistantContext has no memories key and no memory text", () => {
    db().prepare("INSERT INTO memories(id,user_id,kind,content) VALUES('M2',?,'preference','Remember the blue notebook')").run(U);
    const raw = assistantContext(U, new Date());
    const ctx = JSON.parse(raw) as Record<string, unknown>;
    expect(ctx).not.toHaveProperty("memories");
    expect(raw).not.toContain("Remember the blue notebook");
    expect(raw).not.toContain("Likes mornings");
  });
});

describe("AC-2.4 system prompt rules", () => {
  it.each([/Change only what the user asked/i, /Do not create memories/i])("AC-2.4 contains %s", (re) => {
    expect(ASSISTANT_SYSTEM).toMatch(re);
  });
});
