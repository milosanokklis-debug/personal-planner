import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { addDocument, getDocument, updateDocument, upsertGrant } from "@/lib/documents/store";

type Db = ReturnType<typeof openDb>;
const T0 = "2026-01-01T00:00:00.000Z";
const count = (db: Db, t: string) => (db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c;

function setup(): Db {
  const db = openDb(":memory:");
  migrate(db);
  for (const [u, acc] of [["u-1", "acc-1"], ["u-2", "acc-2"]]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(u, `g-${u}`, `${u}@x.y`, "N", "p", T0, T0);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
      .run(acc, u, T0, T0);
  }
  return db;
}
const g = (linkedAccountId: string) => ({ linkedAccountId, scopes: "s", accessTokenEnc: "a" });

describe("documents store scoping", () => {
  let db: Db;
  beforeEach(() => { db = setup(); });

  it("AC-1.2 addDocument rejects a grant owned by another user", () => {
    const other = upsertGrant(db, "u-2", g("acc-2"));
    expect(() => addDocument(db, "u-1", { grantId: other.id, fileId: "f", title: "t" })).toThrow();
    expect(() => addDocument(db, "u-1", { grantId: "nope", fileId: "f", title: "t" })).toThrow();
    expect(count(db, "documents")).toBe(0);
  });

  it("AC-1.3 upsertGrant rejects a linked account owned by another user", () => {
    expect(() => upsertGrant(db, "u-1", g("acc-2"))).toThrow();
    expect(() => upsertGrant(db, "u-1", g("missing"))).toThrow();
    expect(count(db, "doc_grants")).toBe(0);
  });

  it("AC-1.2 updateDocument ignores undefined values", () => {
    const gr = upsertGrant(db, "u-1", g("acc-1"));
    const d = addDocument(db, "u-1", { grantId: gr.id, fileId: "f", title: "Keep" });
    updateDocument(db, "u-1", d.id, { title: undefined, last_error: "boom" });
    const after = getDocument(db, "u-1", d.id)!;
    expect(after.title).toBe("Keep");
    expect(after.last_error).toBe("boom");
  });
});
