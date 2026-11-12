import { describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";

const NOW = "2026-01-01T00:00:00.000Z";
const U = "u-1";

const setup = () => {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare(
    "INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
  ).run(U, "g", "a@b.c", "A", "p", NOW, NOW);
  return db;
};

let n = 0;
const insert = (db: ReturnType<typeof openDb>, col: string, value: unknown) =>
  db
    .prepare(`INSERT INTO todos(id,user_id,title,${col},created_at,updated_at) VALUES(?,?,'t',?,?,?)`)
    .run(`t-${++n}`, U, value, NOW, NOW);

describe("todos new columns", () => {
  it("TODO-1 todos has nullable explainer, link_url, priority", () => {
    const db = setup();
    db.prepare("INSERT INTO todos(id,user_id,title,created_at,updated_at) VALUES('a',?,'t',?,?)").run(U, NOW, NOW);
    const row = db.prepare("SELECT explainer, link_url, priority FROM todos WHERE id='a'").get();
    expect(row).toEqual({ explainer: null, link_url: null, priority: null });
    db.prepare(
      "INSERT INTO todos(id,user_id,title,explainer,link_url,priority,created_at,updated_at) VALUES('b',?,'t','why','https://x.y',2,?,?)",
    ).run(U, NOW, NOW);
    expect(db.prepare("SELECT explainer, link_url, priority FROM todos WHERE id='b'").get()).toEqual({
      explainer: "why",
      link_url: "https://x.y",
      priority: 2,
    });
  });

  it("TODO-2 link_url rejects javascript: and data: URLs", () => {
    const db = setup();
    expect(() => insert(db, "link_url", "javascript:alert(1)")).toThrow(/CHECK constraint/);
    expect(() => insert(db, "link_url", "data:text/html,x")).toThrow(/CHECK constraint/);
    expect(() => insert(db, "link_url", "https://example.com")).not.toThrow();
    expect(() => insert(db, "link_url", "http://example.com")).not.toThrow();
    for (const bad of [
      "httpx://a",
      "http:evil",
      " javascript:alert(1)",
      "vbscript:x",
      "JavaScript:alert(1)",
      "DATA:text/html,x",
    ]) {
      expect(() => insert(db, "link_url", bad)).toThrow(/CHECK constraint/);
    }
  });

  it("TODO-3 explainer over 500 chars rejected", () => {
    const db = setup();
    expect(() => insert(db, "explainer", "a".repeat(501))).toThrow(/CHECK constraint/);
    expect(() => insert(db, "explainer", "a".repeat(500))).not.toThrow();
    expect(() => insert(db, "explainer", "é".repeat(500))).not.toThrow();
    expect(() => insert(db, "explainer", "a\0" + "x".repeat(2000))).toThrow(/CHECK constraint/);
  });

  it("TODO-4 priority out of range rejected", () => {
    const db = setup();
    expect(() => insert(db, "priority", -1)).toThrow(/CHECK constraint/);
    expect(() => insert(db, "priority", 4)).toThrow(/CHECK constraint/);
    expect(() => insert(db, "priority", 1.5)).toThrow(/CHECK constraint/);
    expect(() => insert(db, "priority", 0)).not.toThrow();
    expect(() => insert(db, "priority", 3)).not.toThrow();
  });
});
