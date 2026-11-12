process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addDocument, createExtraction, upsertGrant } from "@/lib/documents/store";
import { decide, getReview } from "@/lib/documents/review";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const T0 = "2026-01-01T00:00:00.000Z";
const URL_ = "https://docs.google.com/document/d/f1";
const users = ["u1", "u2"].map((id) => ({ id, email: `${id}@x.test`, name: id, picture: null }));
const [u1] = users;

type Row = Record<string, unknown>;
const all = (sql: string, ...p: unknown[]) => getDb().prepare(sql).all(...p) as Row[];
const count = (t: string, userId = "u1") =>
  (getDb().prepare(`SELECT COUNT(*) c FROM ${t} WHERE user_id=?`).get(userId) as { c: number }).c;

const goalP = (title: string, over: Row = {}) => ({ title, goal_kind: "personal", ...over });
const schol = (over: Row = {}) => ({
  title: "Merit Award", deadline: "2026-05-01", requirements: [],
  milestones: [{ title: "Draft essay", due: "2026-03-01" }, { title: "Submit form", due: "2026-04-01" }],
  ...over,
});
type In = { key: string; kind: "goal" | "scholarship" | "todo" | "commitment" | "profile_fact"; payload: unknown; change?: "new" | "changed" | "removed" | "same" };

function setup(userId = "u1") {
  const db = getDb();
  const acc = `acc-${userId}`;
  db.prepare("INSERT OR IGNORE INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(userId, `g-${userId}`, `${userId}@x.test`, "N", "p", T0, T0);
  db.prepare("INSERT OR IGNORE INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
    .run(acc, userId, T0, T0);
  const g = upsertGrant(db, userId, { linkedAccountId: acc, scopes: "s", accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
  return addDocument(db, userId, { grantId: g.id, fileId: "f1", title: "Syllabus", webUrl: URL_ });
}
function extract(userId: string, docId: string, items: In[]) {
  createExtraction(getDb(), userId, docId, {
    modified_time: T0, content_hash: "h", status: "ready",
    items: items.map((i) => ({ change: "new" as const, ...i })),
  });
  return getReview(getDb(), userId, docId, { includeSame: true }).items;
}
const idOf = (items: { id: string; key: string }[], key: string) => items.find((i) => i.key === key)!.id;
const acc = (itemId: string) => ({ itemId, action: "accept" as const });


beforeEach(() => {
  migrate(getDb());
  for (const t of ["doc_items", "doc_extractions", "documents", "doc_grants", "todos", "goals", "memories", "linked_accounts"]) {
    getDb().prepare(`DELETE FROM ${t}`).run();
  }
  h.user = u1;
});

type Prev = { previous?: Record<string, unknown> };
const find = (items: unknown[], key: string) => (items as (Row & Prev)[]).find((i) => i.key === key)! as Row & Prev;

describe("review diff data", () => {
  it("AC-D1 changed item carries previous payload from the prior extraction (old title and date)", () => {
    const d = setup();
    extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "Old title", due: "2026-03-01" } }]);
    extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "New title", due: "2026-03-09" }, change: "changed" }]);
    const r = getReview(getDb(), "u1", d.id);
    const it = find(r.items, "t");
    expect(it.change).toBe("changed");
    expect(it.previous?.title).toBe("Old title");
    expect(it.previous?.due).toBe("2026-03-01");
  });

  it("AC-D1 previous comes from the matching key only and after accepting the old version", () => {
    const d = setup();
    const first = extract("u1", d.id, [
      { key: "a", kind: "todo", payload: { title: "A old", due: "2026-03-01" } },
      { key: "b", kind: "todo", payload: { title: "B old", due: "2026-04-01" } },
    ]);
    decide(getDb(), "u1", d.id, first.map((i) => acc(i.id)));
    extract("u1", d.id, [
      { key: "a", kind: "todo", payload: { title: "A new", due: "2026-03-02" }, change: "changed" },
      { key: "b", kind: "todo", payload: { title: "B old", due: "2026-04-01" }, change: "same" },
    ]);
    const r = getReview(getDb(), "u1", d.id);
    expect(find(r.items, "a").previous?.title).toBe("A old");
    expect(find(r.items, "a").previous?.due).toBe("2026-03-01");
  });

  it("AC-D1 new items have no previous; removed items keep their payload", () => {
    const d = setup();
    extract("u1", d.id, [{ key: "g", kind: "goal", payload: goalP("Read") }, { key: "c", kind: "todo", payload: { title: "Was" } }]);
    extract("u1", d.id, [
      { key: "c", kind: "todo", payload: { title: "Now" }, change: "changed" },
      { key: "g", kind: "goal", payload: goalP("Read"), change: "removed" },
      { key: "n", kind: "todo", payload: { title: "Fresh" } },
    ]);
    const r = getReview(getDb(), "u1", d.id);
    expect(find(r.items, "c").previous?.title).toBe("Was");
    expect(find(r.items, "n").previous).toBeUndefined();
    expect((find(r.items, "g").payload as Row).title).toBe("Read");
  });

  it("AC-D1 previous is present in the GET route response", async () => {
    const d = setup();
    extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "Old title" } }]);
    extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "New title" }, change: "changed" }]);
    const { GET } = await import("@/app/api/documents/[id]/review/route");
    const res = await GET(
      new Request(`${ORIGIN}/api/documents/${d.id}/review`, { headers: { origin: ORIGIN } }),
      { params: Promise.resolve({ id: d.id }) },
    );
    const body = await res.json();
    expect(find(body.items, "t").previous?.title).toBe("Old title");
  });
});
