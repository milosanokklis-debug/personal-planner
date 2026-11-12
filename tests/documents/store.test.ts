import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import {
  addDocument,
  createExtraction,
  deleteDocument,
  getItem,
  listDocuments,
  listReview,
  setItemDecision,
} from "@/lib/documents/store";

type Db = ReturnType<typeof openDb>;

const T0 = "2026-01-01T00:00:00.000Z";
const U1 = "u-1";
const U2 = "u-2";
const ACC1 = "acc-1";
const ACC2 = "acc-2";

const rows = (db: Db, sql: string, ...p: unknown[]) => db.prepare(sql).all(...p) as Record<string, unknown>[];
const count = (db: Db, t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const [u, acc] of [[U1, ACC1], [U2, ACC2]]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(u, `g-${u}`, `${u}@x.y`, "N", "p", T0, T0);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
      .run(acc, u, T0, T0);
  }
  return db;
}

const doc = (o: Record<string, unknown> = {}) => ({
  fileId: "f1", title: "Syllabus", webUrl: "https://docs.google.com/f1", ...o,
});
const item = (key: string, change: "new" | "changed" | "removed" | "same" = "new") => ({
  key, kind: "todo" as const, payload: { title: key }, change,
});
const extraction = (o: Record<string, unknown> = {}) => ({
  modified_time: T0, content_hash: "h1", status: "ready" as const, items: [item("a"), item("b", "changed")], ...o,
});

describe("documents store", () => {
  let db: Db;
  beforeEach(() => { db = setup(); });

  it("AC-1.1 migrate creates the four tables", () => {
    const names = rows(db, "SELECT name FROM sqlite_master WHERE type='table'").map((r) => r.name);
    for (const t of ["doc_grants", "documents", "doc_extractions", "doc_items"]) expect(names).toContain(t);
  });

  it("AC-1.1 migrate is idempotent", () => {
    expect(() => migrate(db)).not.toThrow();
    expect(count(db, "documents")).toBe(0);
  });

  it("AC-1.2 addDocument twice for the same file id gives one row", () => {
    const a = addDocument(db, U1, doc());
    const b = addDocument(db, U1, doc());
    expect(b.id).toBe(a.id);
    expect(listDocuments(db, U1)).toHaveLength(1);
    expect(count(db, "documents")).toBe(1);
  });

  it("AC-1.2 another user's listDocuments does not see it", () => {
    addDocument(db, U1, doc());
    expect(listDocuments(db, U2)).toEqual([]);
  });

  it("AC-1.3 listReview returns the latest ready extraction's items with change and status", () => {
    const d = addDocument(db, U1, doc());
    createExtraction(db, U1, d.id, extraction({ content_hash: "old", items: [item("old")] }));
    createExtraction(db, U1, d.id, extraction({ modified_time: "2026-02-01T00:00:00.000Z", content_hash: "new" }));
    const review = listReview(db, U1, d.id);
    expect(review.map((i) => i.key).sort()).toEqual(["a", "b"]);
    expect(review.find((i) => i.key === "b")?.change).toBe("changed");
    expect(review.every((i) => typeof i.status === "string")).toBe(true);
  });

  it("AC-1.3 other users' items are never returned", () => {
    const d = addDocument(db, U1, doc());
    createExtraction(db, U1, d.id, extraction());
    const [first] = listReview(db, U1, d.id);
    expect(listReview(db, U2, d.id)).toEqual([]);
    expect(getItem(db, U2, first.id)).toBeUndefined();
    setItemDecision(db, U2, first.id, { status: "accepted" });
    expect(getItem(db, U1, first.id)?.status).toBe(first.status);
  });

  it("AC-1.3 setItemDecision updates own item", () => {
    const d = addDocument(db, U1, doc());
    createExtraction(db, U1, d.id, extraction());
    const [first] = listReview(db, U1, d.id);
    setItemDecision(db, U1, first.id, { status: "accepted", target_kind: "todo", target_id: "t1" });
    const got = getItem(db, U1, first.id);
    expect(got?.status).toBe("accepted");
    expect(got?.target_id).toBe("t1");
  });

  it("AC-1.4 deleteDocument cascades extractions and items", () => {
    const d = addDocument(db, U1, doc());
    createExtraction(db, U1, d.id, extraction());
    expect(count(db, "doc_items")).toBe(2);
    deleteDocument(db, U1, d.id);
    expect(count(db, "documents")).toBe(0);
    expect(count(db, "doc_extractions")).toBe(0);
    expect(count(db, "doc_items")).toBe(0);
  });
});
