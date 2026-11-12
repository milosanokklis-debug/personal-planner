process.env.DATABASE_PATH = ":memory:";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addDocument, getDocument, updateDocument, upsertGrant } from "@/lib/documents/store";
import { pollDocuments } from "@/lib/documents/poll";

const order = vi.hoisted(() => [] as string[]);
vi.mock("@/lib/integrations/google/docs", () => ({
  getFileMeta: async (_d: unknown, _u: unknown, _a: unknown, id: string) => {
    order.push(id);
    return { modifiedTime: "2030-01-01T00:00:00.000Z" };
  },
  exportText: async () => "text",
}));
vi.mock("@/lib/documents/extract", () => ({ extractDocument: async () => ({ ok: true }) }));

const T0 = "2026-01-01T00:00:00.000Z";

function seed() {
  const db = getDb();
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES('u1','g1','u1@x.test','N','p',?,?)").run(T0, T0);
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('acc','u1','google','x',?,?)").run(T0, T0);
  const g = upsertGrant(db, "u1", { linkedAccountId: "acc", scopes: "drive.file", accessTokenEnc: "a" });
  const ids: string[] = [];
  for (const [i, mt] of ["2026-03-01", "2026-01-01", "2026-02-01"].entries()) {
    const d = addDocument(db, "u1", { grantId: g.id, fileId: `file${i}`, title: `d${i}`, webUrl: null } as never);
    updateDocument(db, "u1", d.id, { modified_time: mt });
    ids.push(d.id);
  }
  return { db, ids };
}

describe("poll time budget", () => {
  it("goes oldest modified_time first and starts nothing once the budget is spent", async () => {
    const { db, ids } = seed();
    let t = 0;
    const clock = () => (t += 100);
    const r = await pollDocuments(db, "u1", { agent: async () => ({ ok: true, value: {} }), now: new Date(), budgetMs: 150, clock });
    expect(order).toEqual(["file1"]);
    expect(r.extracted).toBe(1);
    expect(getDocument(db, "u1", ids[1])?.modified_time).toBe("2030-01-01T00:00:00.000Z");
    expect(getDocument(db, "u1", ids[2])?.modified_time).toBe("2026-02-01");
    expect(getDocument(db, "u1", ids[0])?.modified_time).toBe("2026-03-01");
  });
});
