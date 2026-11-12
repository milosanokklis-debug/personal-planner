process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addDocument, createExtraction, upsertGrant } from "@/lib/documents/store";
import { decide, getReview } from "@/lib/documents/review";
import { diffItems } from "@/lib/documents/diff";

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

const routes = () => import("@/app/api/documents/[id]/review/route");
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string, id: string, body?: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}/api/documents/${id}/review`, {
    method,
    headers: { ...(origin ? { origin } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeEach(() => {
  migrate(getDb());
  for (const t of ["doc_items", "doc_extractions", "documents", "doc_grants", "todos", "goals", "memories", "linked_accounts"]) {
    getDb().prepare(`DELETE FROM ${t}`).run();
  }
  h.user = u1;
});

describe("doc review", () => {
  it("AC-5.1 ready extraction with nothing accepted creates no goals, todos or memories", () => {
    const d = setup();
    extract("u1", d.id, [
      { key: "g", kind: "goal", payload: goalP("Read") },
      { key: "s", kind: "scholarship", payload: schol() },
      { key: "t", kind: "todo", payload: { title: "Buy book" } },
      { key: "p", kind: "profile_fact", payload: { text: "Prefers mornings" } },
    ]);
    const r = getReview(getDb(), "u1", d.id);
    expect(r.items).toHaveLength(4);
    expect(count("goals")).toBe(0);
    expect(count("todos")).toBe(0);
    expect(count("memories")).toBe(0);
  });

  it("AC-5.2 accepting goal and scholarship creates goals, milestone todos and records targets", () => {
    const d = setup();
    const items = extract("u1", d.id, [
      { key: "g", kind: "goal", payload: goalP("Read", { deadline: "2026-06-01" }) },
      { key: "s", kind: "scholarship", payload: schol() },
    ]);
    decide(getDb(), "u1", d.id, [acc(idOf(items, "g")), acc(idOf(items, "s"))]);
    const goals = all("SELECT * FROM goals WHERE user_id='u1' ORDER BY title");
    expect(goals).toHaveLength(2);
    for (const g of goals) expect(String(g.notes)).toMatch(/^From doc: Syllabus/);
    const sg = goals.find((g) => g.title === "Merit Award")!;
    const todos = all("SELECT * FROM todos WHERE goal_id=? ORDER BY due", sg.id);
    expect(todos.map((t) => [t.title, t.due, t.link_url])).toEqual([
      ["Draft essay", "2026-03-01", URL_],
      ["Submit form", "2026-04-01", URL_],
    ]);
    const di = all("SELECT * FROM doc_items WHERE document_id=? AND status='accepted'", d.id);
    expect(di).toHaveLength(2);
    const byKey = (k: string) => di.find((i) => i.id === idOf(items, k))!;
    const rg = goals.find((g) => g.title === "Read")!;
    expect([byKey("g").target_kind, byKey("g").target_id]).toEqual(["goal", rg.id]);
    expect([byKey("s").target_kind, byKey("s").target_id]).toEqual(["goal", sg.id]);
  });

  it("AC-5.3 edit decision uses edited title and due", () => {
    const d = setup();
    const items = extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "Old", due: "2026-03-01" } }]);
    decide(getDb(), "u1", d.id, [{ itemId: items[0].id, action: "edit", payload: { title: "New", due: "2026-03-09" } }]);
    const t = all("SELECT * FROM todos WHERE user_id='u1'");
    expect(t).toHaveLength(1);
    expect([t[0].title, t[0].due]).toEqual(["New", "2026-03-09"]);
  });

  it("AC-5.3 invalid edit returns 400 via route and creates nothing", async () => {
    const d = setup();
    const items = extract("u1", d.id, [
      { key: "a", kind: "todo", payload: { title: "A" } },
      { key: "t", kind: "todo", payload: { title: "Old" } },
    ]);
    const { POST } = await routes();
    const res = await POST(req("POST", d.id, {
      decisions: [acc(idOf(items, "a")), { itemId: idOf(items, "t"), action: "edit", payload: { title: "X", due: "not-a-date" } }],
    }), ctx(d.id));
    expect(res.status).toBe(400);
    expect(count("todos")).toBe(0);
    expect(count("goals")).toBe(0);
  });

  it("AC-5.4 changed goal is updated not duplicated; removed todo deleted unless done", () => {
    const d = setup();
    const first = extract("u1", d.id, [
      { key: "g", kind: "goal", payload: goalP("Read") },
      { key: "open", kind: "todo", payload: { title: "Open" } },
      { key: "done", kind: "todo", payload: { title: "Done" } },
    ]);
    decide(getDb(), "u1", d.id, first.map((i) => acc(i.id)));
    getDb().prepare("UPDATE todos SET done_at=? WHERE title='Done'").run(T0);
    const second = extract("u1", d.id, [
      { key: "g", kind: "goal", payload: goalP("Read more"), change: "changed" },
      { key: "open", kind: "todo", payload: { title: "Open" }, change: "removed" },
      { key: "done", kind: "todo", payload: { title: "Done" }, change: "removed" },
    ]);
    decide(getDb(), "u1", d.id, second.filter((i) => i.change !== "same" && i.status === "pending").map((i) => acc(i.id)));
    const goals = all("SELECT * FROM goals WHERE user_id='u1'");
    expect(goals).toHaveLength(1);
    expect(goals[0].title).toBe("Read more");
    const todos = all("SELECT title FROM todos WHERE user_id='u1'");
    expect(todos.map((t) => t.title)).toEqual(["Done"]);
  });

  it("AC-5.5 rejected item creates nothing and unchanged next time is not new", () => {
    const d = setup();
    const first = extract("u1", d.id, [{ key: "g", kind: "goal", payload: goalP("Read") }]);
    decide(getDb(), "u1", d.id, [{ itemId: first[0].id, action: "reject" }]);
    expect(count("goals")).toBe(0);
    const prev = [{ key: "g", kind: "goal" as const, payload: goalP("Read") }];
    const next = diffItems(prev, prev);
    expect(next[0].change).toBe("same");
    extract("u1", d.id, next);
    const def = getReview(getDb(), "u1", d.id);
    expect(def.items.filter((i) => i.key === "g" && (i.status === "pending" || i.change === "new"))).toHaveLength(0);
    const r = getReview(getDb(), "u1", d.id, { includeSame: true });
    expect(r.items.find((i) => i.key === "g")!.status).toBe("rejected");
    expect(r.items.filter((i) => i.status === "pending")).toHaveLength(0);
    expect(count("goals")).toBe(0);
  });

  it("AC-5.6 other user's document returns 404 on GET and POST", async () => {
    const d = setup("u2");
    h.user = u1;
    const { GET, POST } = await routes();
    expect((await GET(req("GET", d.id), ctx(d.id))).status).toBe(404);
    expect((await POST(req("POST", d.id, { acceptAllNew: true }), ctx(d.id))).status).toBe(404);
  });

  it("AC-5.6 own document GET returns 200 with items and POST decisions creates the target", async () => {
    const d = setup();
    const items = extract("u1", d.id, [{ key: "t", kind: "todo", payload: { title: "Buy book" } }]);
    const { GET, POST } = await routes();
    const g = await GET(req("GET", d.id), ctx(d.id));
    expect(g.status).toBe(200);
    const body = await g.json();
    expect(Array.isArray(body.items)).toBe(true);
    expect(body.items).toHaveLength(1);
    const res = await POST(req("POST", d.id, { decisions: [acc(items[0].id)] }), ctx(d.id));
    expect(res.status).toBe(200);
    expect(all("SELECT title FROM todos WHERE user_id='u1'").map((t) => t.title)).toEqual(["Buy book"]);
  });

  it("AC-5.6 bad Origin returns 403", async () => {
    const d = setup();
    const { POST } = await routes();
    const res = await POST(req("POST", d.id, { acceptAllNew: true }, "https://evil.example.com"), ctx(d.id));
    expect(res.status).toBe(403);
  });

  it("AC-5.6 accepting profile_fact proposes one preference memory", () => {
    const d = setup();
    const items = extract("u1", d.id, [{ key: "p", kind: "profile_fact", payload: { text: "Prefers mornings" } }]);
    decide(getDb(), "u1", d.id, [acc(items[0].id)]);
    const m = all("SELECT * FROM memories WHERE user_id='u1'");
    expect(m).toHaveLength(1);
    expect(m[0].kind).toBe("preference");
    expect(m[0].status).toBe("proposed");
    expect(String(m[0].content)).toContain("Prefers mornings");
  });
});
