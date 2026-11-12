import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDb } from "@/lib/db";
import { createGoal } from "@/lib/goals";
import { diffItems } from "@/lib/documents/diff";
import { extractDocument, type DocAgent } from "@/lib/documents/extract";
import { addDocument, createExtraction, latestExtraction, listReview, upsertGrant } from "@/lib/documents/store";
import haikuBasic from "./fixtures/agent-haiku-basic.json";
import sonnetBasic from "./fixtures/agent-sonnet-basic.json";
import haikuPast from "./fixtures/agent-haiku-past.json";
import sonnetPast from "./fixtures/agent-sonnet-past.json";
import haikuNext from "./fixtures/agent-haiku-next.json";
import sonnetNext from "./fixtures/agent-sonnet-next.json";

type Db = ReturnType<typeof openDb>;
type Req = Parameters<DocAgent>[0];
const T0 = "2026-01-01T00:00:00.000Z";
const U = "u-1";
const NOW = new Date("2026-03-01T12:00:00Z");
const TODAY = "2026-03-01";
const DOC_TEXT = "Rotary Award essay due April 15. SYLLABUS-MARKER";

function setup() {
  const db = openDb(":memory:");
  migrate(db);
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
    .run(U, "g-u", "u@x.y", "N", "p", T0, T0);
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
    .run("acc-1", U, T0, T0);
  const grant = upsertGrant(db, U, {
    linkedAccountId: "acc-1", scopes: "drive.file", accessTokenEnc: "a", refreshTokenEnc: "r",
    expiresAt: "2099-01-01T00:00:00.000Z",
  });
  const doc = addDocument(db, U, { grantId: grant.id, fileId: "f1", title: "Doc", webUrl: "https://docs.google.com/f1" });
  return { db, docId: doc.id };
}

const fake = (haiku: unknown, sonnet: unknown, calls: Req[] = []): DocAgent => async (req) => {
  calls.push(req);
  return { ok: true, value: req.model === "haiku" ? haiku : sonnet };
};
const opts = (agent: DocAgent) => ({ agent, now: NOW, modifiedTime: T0, contentHash: "h1" });

const prev = [
  { key: "g1", kind: "goal", payload: { title: "Run a 10k", goal_kind: "gym" } },
  { key: "g2", kind: "goal", payload: { title: "Finish thesis", goal_kind: "work" } },
  { key: "s1", kind: "scholarship", payload: { title: "Old Award", deadline: "2026-05-01", requirements: [] } },
] as const;
const next = [
  { key: "g1", kind: "goal", payload: { title: "Run a 10k", goal_kind: "gym" } },
  { key: "g2", kind: "goal", payload: { title: "Finish thesis ASAP", goal_kind: "work" } },
  { key: "g3", kind: "goal", payload: { title: "Learn Spanish", goal_kind: "personal" } },
] as const;

describe("doc extraction", () => {
  let db: Db;
  let docId: string;
  beforeEach(() => { ({ db, docId } = setup()); });

  const seedPrev = () =>
    createExtraction(db, U, docId, {
      status: "ready", modified_time: T0, content_hash: "h0",
      items: prev.map((p) => ({ ...p, change: "new" as const })),
    });

  it("AC-4.1 goals and a scholarship with milestones become a ready extraction", async () => {
    const calls: Req[] = [];
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(fake(haikuBasic, sonnetBasic, calls)));
    expect(r.ok).toBe(true);
    expect(calls.map((c) => c.model)).toEqual(["haiku", "sonnet"]);
    expect(latestExtraction(db, U, docId)?.status).toBe("ready");
    const items = listReview(db, U, docId);
    expect(items.filter((i) => i.kind === "goal")).toHaveLength(2);
    const s = items.find((i) => i.kind === "scholarship")!;
    const ms = (s.payload as { milestones: { title: string; due: string }[] }).milestones;
    expect(ms.length).toBeGreaterThanOrEqual(4);
    for (const m of ms) {
      expect(m.due > TODAY).toBe(true);
      expect(m.due < "2026-04-15").toBe(true);
    }
    expect(ms.map((m) => m.due)).toEqual([...ms.map((m) => m.due)].sort());
    const last = ms[ms.length - 1];
    expect(last.title).toBe("Submit Rotary Award");
    expect(last.due).toBe("2026-04-14");
    const firstLetter = ms.findIndex((m) => /letter/i.test(m.title));
    const submit = ms.findIndex((m) => /submit/i.test(m.title));
    expect(firstLetter).toBeGreaterThanOrEqual(0);
    expect(firstLetter).toBeLessThan(submit);
  });

  it("AC-4.1 sonnet input has previous items, goal titles and the document block", async () => {
    createGoal(db, U, { kind: "personal", title: "My Existing Goal" });
    createExtraction(db, U, docId, {
      status: "ready", modified_time: T0, content_hash: "h0",
      items: [{ key: "old-1", kind: "todo", payload: { title: "Old thing" }, change: "new" }],
    });
    const calls: Req[] = [];
    await extractDocument(db, U, docId, DOC_TEXT, opts(fake(haikuBasic, sonnetBasic, calls)));
    const sonnet = calls.find((c) => c.model === "sonnet")!;
    expect(sonnet.input).toContain("My Existing Goal");
    expect(sonnet.input).toContain("old-1");
    expect(sonnet.input).toMatch(/<document>[\s\S]*SYLLABUS-MARKER[\s\S]*<\/document>/);
  });

  const item = (o: Record<string, unknown> = {}) => ({ key: "t1", kind: "todo", payload: { title: "x" }, ...o });
  const many = Array.from({ length: 61 }, (_, i) => item({ key: `k-${i}` }));
  it.each([
    ["AC-4.2 malformed (not an object)", "oops"],
    ["AC-4.2 missing items", { nope: [] }],
    ["AC-4.2 61 items", { items: many }],
    ["AC-4.2 title over 120", { items: [item({ payload: { title: "x".repeat(121) } })] }],
    ["AC-4.2 string over 500", { items: [item({ payload: { title: "x", notes: "y".repeat(501) } })] }],
    ["AC-4.2 bad date", { items: [item({ payload: { title: "x", due: "03/01/2026" } })] }],
    ["AC-4.2 duplicate keys", { items: [item(), item()] }],
    ["AC-4.2 bad key chars", { items: [item({ key: "Bad Key" })] }],
    ["AC-4.2 unknown kind", { items: [item({ kind: "mystery" })] }],
  ])("%s -> failed with zero items", async (_n, bad) => {
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(fake(bad, bad)));
    expect(r.ok).toBe(false);
    const ex = latestExtraction(db, U, docId);
    expect(ex?.status).toBe("failed");
    expect(ex?.error).toBeTruthy();
    expect(listReview(db, U, docId)).toEqual([]);
  });

  it.each(["haiku", "sonnet"] as const)("AC-4.2 agent ok:false on %s -> failed, no throw", async (model) => {
    const agent: DocAgent = async (req) =>
      req.model === model ? { ok: false, error: "boom" } : { ok: true, value: haikuBasic };
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(agent));
    expect(r.ok).toBe(false);
    expect(latestExtraction(db, U, docId)?.status).toBe("failed");
    expect(latestExtraction(db, U, docId)?.error).toBeTruthy();
  });

  it("AC-4.3 diffItems marks same, changed, removed and new", () => {
    const out = diffItems([...prev], [...next]);
    const by = Object.fromEntries(out.map((i) => [i.key, i]));
    expect(by.g1.change).toBe("same");
    expect(by.g2.change).toBe("changed");
    expect(by.g3.change).toBe("new");
    expect(by.s1.change).toBe("removed");
    expect(by.s1.kind).toBe("scholarship");
    expect(by.s1.payload).toEqual(prev[2].payload);
    expect(out).toHaveLength(4);
  });

  it("AC-4.3 extractDocument diffs against the prior ready extraction", async () => {
    seedPrev();
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(fake(haikuNext, sonnetNext)));
    expect(r.ok).toBe(true);
    const by = Object.fromEntries(listReview(db, U, docId).map((i) => [i.key, i.change]));
    expect(by).toEqual({ g1: "same", g2: "changed", g3: "new", s1: "removed" });
  });

  it("AC-4.4 removed items keep their previous kind and payload end to end", async () => {
    const seeded = seedPrev();
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(fake(haikuNext, sonnetNext)));
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error(r.error);
    expect(r.extractionId).not.toBe(seeded.id);
    const s1 = listReview(db, U, docId).find((i) => i.key === "s1")!;
    expect(s1.change).toBe("removed");
    expect(s1.kind).toBe("scholarship");
    expect(s1.payload).toMatchObject({ title: "Old Award" });
  });

  it("AC-4.5 a scholarship past its deadline is flagged deadline_passed", async () => {
    const r = await extractDocument(db, U, docId, DOC_TEXT, opts(fake(haikuPast, sonnetPast)));
    expect(r.ok).toBe(true);
    const s = listReview(db, U, docId).find((i) => i.kind === "scholarship")!;
    expect((s.payload as { flags?: string[] }).flags).toContain("deadline_passed");
  });
});
