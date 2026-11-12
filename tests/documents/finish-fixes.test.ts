import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addDocument, createExtraction, listReview, upsertGrant, updateDocument } from "@/lib/documents/store";
import { decide } from "@/lib/documents/review";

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
const linked = (key: string) => all("SELECT target_kind, target_id FROM doc_items WHERE document_id=? AND key=? AND status='accepted' ORDER BY decided_at DESC, rowid DESC LIMIT 1", docId, key);
const todoItem = (title = "Submit lab report", due = "2026-03-20") => ({ key: "t1", kind: "todo", payload: { title, due } });
const scholarship = { key: "s1", kind: "scholarship", payload: { title: "Merit Award", deadline: "2026-06-01", requirements: [], milestones: [{ title: "Draft essay", due: "2026-04-01" }, { title: "Ask referee", due: "2026-04-15" }] } };
const commitment = { key: "c1", kind: "commitment", payload: { title: "Gym", frequency: "3x/week", duration_min: 45 } };


let grantId: string;
beforeEach(() => { grantId = (all("SELECT id FROM doc_grants WHERE user_id=?", U)[0] as { id: string }).id; });

describe("FIX-A removed scholarship deletes undone milestone todos", () => {
  it("FIX-A accepting a removed scholarship keeps done milestone todos, deletes undone ones, deactivates goal", () => {
    acceptAll(extract([scholarship]));
    db.prepare("UPDATE todos SET done_at=? WHERE user_id=? AND source_ref=?").run(T0, U, `${docId}:s1:0`);
    acceptAll(extract([{ key: "s1", kind: "scholarship", payload: scholarship.payload, change: "removed" }]));
    const refs = all("SELECT source_ref FROM todos WHERE user_id=? ORDER BY source_ref", U).map((r) => r.source_ref);
    expect(refs).toEqual([`${docId}:s1:0`]);
    expect(all("SELECT active FROM goals WHERE user_id=? AND title=?", U, "Merit Award")).toEqual([{ active: 0 }]);
  });
});

describe("FIX-B web_url validation", () => {
  const url = (webUrl: string, fileId: string) => addDocument(db, U, { grantId, fileId, title: "D", webUrl }).web_url;
  it.each([["javascript:alert(1)"], ["http://docs.google.com/x"], ["https://evil.example/x"], ["not a url"]])("FIX-B rejects %s", (u) => {
    expect(url(u, "bad-" + u)).toBeNull();
  });
  it("FIX-B keeps docs.google.com and drive.google.com https urls", () => {
    expect(url("https://docs.google.com/document/d/a", "ok1")).toBe("https://docs.google.com/document/d/a");
    expect(url("https://drive.google.com/file/d/b", "ok2")).toBe("https://drive.google.com/file/d/b");
  });
  it("FIX-B a todo from a doc with a bad url has null link_url", () => {
    const d = addDocument(db, U, { grantId, fileId: "bad2", title: "Bad", webUrl: "javascript:alert(1)" });
    createExtraction(db, U, d.id, { modified_time: T0, content_hash: "h", status: "ready", items: [{ change: "new", key: "t1", kind: "todo", payload: { title: "X", due: "2026-03-20" } }] as never });
    decide(db, U, d.id, listReview(db, U, d.id).map((i) => ({ itemId: i.id, action: "accept" as const })));
    expect(all("SELECT link_url FROM todos WHERE user_id=?", U)).toEqual([{ link_url: null }]);
  });
});

describe("FIX-C re-adding a lost document", () => {
  it("FIX-C re-add of a lost doc resets status, last_error and modified_time", () => {
    updateDocument(db, U, docId, { status: "lost", last_error: "gone", modified_time: T0 });
    const r = addDocument(db, U, { grantId, fileId: "f1", title: "Syllabus", webUrl: URL_ });
    expect(r.id).toBe(docId);
    expect(r.status).toBe("active");
    expect(r.last_error).toBeNull();
    expect(r.modified_time).toBeNull();
  });
  it("FIX-C re-add of an active doc keeps its modified_time", () => {
    updateDocument(db, U, docId, { modified_time: T0 });
    const r = addDocument(db, U, { grantId, fileId: "f1", title: "Syllabus", webUrl: URL_ });
    expect(r.status).toBe("active");
    expect(r.modified_time).toBe(T0);
  });
});
