process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import * as autofill from "@/lib/documents/autofill";
import { AUTOFILL_THROTTLE_MS, buildAutofillContext, proposeAutofill, runAutofillIfDue } from "@/lib/documents/autofill";
import { getReview } from "@/lib/documents/review";
import { addDocument, createExtraction, listDocuments, setItemDecision } from "@/lib/documents/store";
import type { DocAgent, DocAgentRequest } from "@/lib/documents/extract";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => h.user,
}));
const fake = vi.hoisted(() => ({ value: null as unknown, calls: 0, boom: false }));
vi.mock("@/lib/documents/agent", () => ({
  createDocAgent: () => async () => {
    fake.calls++;
    if (fake.boom) throw new Error("SECRET-INTERNAL-boom");
    return { ok: true, value: fake.value };
  },
}));

const ORIGIN = "https://planner.example.com";
const T0 = "2026-01-01T00:00:00.000Z";
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const proposal = {
  items: [
    { key: "g1", kind: "goal", payload: { title: "Run a 10k", goal_kind: "gym" } },
    { key: "g2", kind: "goal", payload: { title: "Read daily", goal_kind: "personal" } },
  ],
};
let calls: DocAgentRequest[] = [];
const mk = (value: unknown): DocAgent => async (req) => {
  calls.push(req);
  return { ok: true, value };
};
const autofillDoc = () => listDocuments(getDb(), "u1").find((d) => d.kind === "autofill");

beforeEach(() => {
  h.user = me;
  fake.value = proposal;
  fake.calls = 0;
  fake.boom = false;
  calls = [];
  const db = getDb();
  migrate(db);
  for (const t of ["doc_items", "doc_extractions", "goals", "todos", "events", "memories", "documents", "doc_grants", "linked_accounts", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("u1", "g-u1", "u1@x.test", "N", "p", T0, T0);
});
afterEach(() => vi.useRealTimers());

describe("autofill follow-ups", () => {
  it("(a) a never-reviewed pending suggestion stays pending and visible on the next run", async () => {
    const now = new Date("2026-03-10T12:00:00Z");
    await proposeAutofill(getDb(), "u1", { agent: mk(proposal), now });
    await proposeAutofill(getDb(), "u1", { agent: mk(proposal), now: new Date(now.getTime() + 7 * 3600_000) });
    const shown = getReview(getDb(), "u1", autofillDoc()!.id).items;
    expect(shown.map((i) => i.key).sort()).toEqual(["g1", "g2"]);
    expect(shown.every((i) => i.status === "pending" && i.change !== "same")).toBe(true);
  });

  it("(b) the throttle uses the latest extraction of any status: a failed run is not retried inside the window", async () => {
    const real = new Date();
    await proposeAutofill(getDb(), "u1", { agent: async () => ({ ok: false, error: "down" }), now: real });
    expect(autofillDoc()).toBeDefined();
    const early = await runAutofillIfDue(getDb(), "u1", new Date(real.getTime() + 60_000), { agent: mk(proposal) });
    expect(calls).toHaveLength(0);
    expect(early.ran).toBe(false);
    const late = await runAutofillIfDue(getDb(), "u1", new Date(real.getTime() + AUTOFILL_THROTTLE_MS + 60_000), { agent: mk(proposal) });
    expect(calls).toHaveLength(1);
    expect(late.ran).toBe(true);
  });

  it("(b2) an accepted autofill item the agent omits next run is not marked removed", async () => {
    const now = new Date("2026-03-10T12:00:00Z");
    await proposeAutofill(getDb(), "u1", { agent: mk(proposal), now });
    const doc = autofillDoc()!;
    const row = getDb().prepare("SELECT id FROM doc_items WHERE document_id=? AND key='g1'").get(doc.id) as { id: string };
    setItemDecision(getDb(), "u1", row.id, { status: "accepted" });
    await proposeAutofill(getDb(), "u1", { agent: mk({ items: [proposal.items[1]] }), now: new Date(now.getTime() + 7 * 3600_000) });
    const items = getReview(getDb(), "u1", doc.id).items;
    expect(items.filter((i) => i.change === "removed").map((i) => i.key)).not.toContain("g1");
    expect(getDb().prepare("SELECT status FROM doc_items WHERE document_id=? AND key='g1' ORDER BY rowid DESC LIMIT 1").get(doc.id)).not.toMatchObject({ status: "removed" });
  });

  it("(c) an all-day event (YYYY-MM-DD) today and inside the window is in the context", () => {
    const db = getDb();
    const ins = db.prepare("INSERT INTO events(id,user_id,source,external_id,title,\"start\",\"end\") VALUES(?,?,?,?,?,?,?)");
    ins.run("e1", "u1", "s", "x1", "ALLDAYTODAY Birthday", "2026-03-10", "2026-03-11");
    ins.run("e2", "u1", "s", "x2", "ALLDAYLATER Holiday", "2026-03-20", "2026-03-21");
    const c = buildAutofillContext(db, "u1", new Date("2026-03-10T12:00:00Z"));
    expect(c.json).toContain("ALLDAYTODAY Birthday");
    expect(c.json).toContain("ALLDAYLATER Holiday");
  });
});

describe("getPendingSuggestions", () => {
  const load = () => {
    const f = (autofill as Record<string, unknown>).getPendingSuggestions;
    expect(f, "getPendingSuggestions exported from src/lib/documents/autofill.ts").toBeTypeOf("function");
    return f as (db: unknown, userId: string) => Array<{ key: string; status: string }>;
  };
  const mkDoc = (userId: string, kind: "autofill" | "upload", fileId: string, items: Array<[string, string]>) => {
    const db = getDb();
    const d = addDocument(db, userId, { kind, fileId, title: fileId });
    createExtraction(db, userId, d.id, {
      status: "ready",
      items: items.map(([key, change]) => ({ key, kind: "goal", payload: { title: key, goal_kind: "gym" }, change })) as never,
    });
    return d;
  };
  const decide = (userId: string, docId: string, key: string, status: "rejected" | "accepted") => {
    const row = getDb().prepare("SELECT id FROM doc_items WHERE document_id=? AND key=?").get(docId, key) as { id: string };
    setItemDecision(getDb(), userId, row.id, { status });
  };

  it("returns only pending items of the user's autofill document", () => {
    const db = getDb();
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("u2", "g-u2", "u2@x.test", "N", "p", T0, T0);
    const mine = mkDoc("u1", "autofill", "autofill", [["new1", "new"], ["chg1", "changed"], ["same1", "same"], ["rem1", "removed"], ["rej1", "new"]]);
    decide("u1", mine.id, "rej1", "rejected");
    mkDoc("u1", "upload", "other-doc", [["otherdoc", "new"]]);
    mkDoc("u2", "autofill", "autofill", [["otheruser", "new"]]);
    const keys = load()(db, "u1").map((i) => i.key).sort();
    expect(keys).toEqual(["chg1", "new1"]);
  });

  it("returns an empty array when the user has no autofill document", () => {
    expect(load()(getDb(), "u1")).toEqual([]);
  });
});

describe("POST /api/documents/autofill follow-ups", () => {
  const route = () => import("@/app/api/documents/autofill/route");
  const req = (body: unknown = {}) =>
    new Request(`${ORIGIN}/api/documents/autofill`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    });

  it("(d) returns 502 with a generic body when the agent run failed", async () => {
    fake.boom = true;
    const res = await (await route()).POST(req({}));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain("SECRET-INTERNAL");
    expect(JSON.parse(text)).toHaveProperty("error");
  });


  it("(d) force is rate-capped: a second forced run within 30 s is refused (429), allowed after 30 s", async () => {
    // seam: fake Date via vitest timers; the route reads `new Date()`.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-03-10T12:00:00Z"));
    const { POST } = await route();
    expect((await POST(req({ force: true }))).status).toBe(200);
    expect(fake.calls).toBe(1);
    vi.setSystemTime(new Date("2026-03-10T12:00:10Z"));
    const limited = await POST(req({ force: true }));
    expect(limited.status).toBe(429);
    expect(await limited.text()).not.toMatch(/SECRET|stack|Error:/);
    expect(fake.calls).toBe(1);
    vi.setSystemTime(new Date("2026-03-10T12:00:31Z"));
    expect((await POST(req({ force: true }))).status).toBe(200);
    expect(fake.calls).toBe(2);
  });
});
