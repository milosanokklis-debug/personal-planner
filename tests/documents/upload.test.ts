process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { getReview, decide } from "@/lib/documents/review";
import { listDocuments } from "@/lib/documents/store";
import { csvToText } from "@/lib/documents/sheet";
import type { DocAgent } from "@/lib/documents/extract";
import { UploadError, handleUpload } from "@/lib/documents/upload";
import basic from "./fixtures/agent-haiku-basic.json";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => h.user,
}));
// The route builds its own production agent; swap in the fake one so no model is called.
const fake = vi.hoisted(() => ({ value: null as unknown, calls: 0 }));
vi.mock("@/lib/documents/agent", () => ({
  createDocAgent: () => async () => {
    fake.calls++;
    return { ok: true, value: fake.value };
  },
}));

const ORIGIN = "https://planner.example.com";
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = new Date("2026-03-10T12:00:00Z");
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const CSV = "Goal,Due\nRun a 10k,June\nFinish thesis,July\n";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const enc = (s: string) => new Uint8Array(Buffer.from(s));
const agent: DocAgent = async () => ({ ok: true, value: basic });
const agentChanged: DocAgent = async () => ({ ok: true, value: { items: [{ key: "g1", kind: "goal", payload: { title: "Run a marathon", goal_kind: "gym" } }] } });
const agentTodo: DocAgent = async () => ({ ok: true, value: { items: [{ key: "t1", kind: "todo", payload: { title: "Email advisor", due: "2026-04-01", estimate_min: 30 } }] } });
const MARK = "ZZRAWMARKER";
const xlsx = new Uint8Array(readFileSync(join(__dirname, "fixtures/sheet-real.xlsx")));

function seed() {
  const db = getDb();
  migrate(db);
  for (const t of ["doc_items", "doc_extractions", "goals", "todos", "documents", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  for (const id of ["u1", "u2"])
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run(id, `g-${id}`, `${id}@x.test`, "N", "p", T0, T0);
  return db;
}
const count = (t: string, u = "u1") => (getDb().prepare(`SELECT COUNT(*) c FROM ${t} WHERE user_id=?`).get(u) as { c: number }).c;
const nExtractions = () => (getDb().prepare("SELECT COUNT(*) c FROM doc_extractions").get() as { c: number }).c;
const up = (name: string, bytes: Uint8Array, a: DocAgent = agent, userId = "u1") => handleUpload(getDb(), userId, { name, bytes }, { agent: a, now: NOW });
const status = async (p: Promise<unknown>) => {
  try { await p; return null; } catch (e) { return e instanceof UploadError ? { status: e.status, message: e.message } : e; }
};

const postFile = (file: File | null, origin: string | null = ORIGIN) => {
  const fd = new FormData();
  if (file) fd.set("file", file);
  return new Request(`${ORIGIN}/api/documents/upload`, { method: "POST", headers: origin ? { origin } : {}, body: fd });
};
const route = () => import("@/app/api/documents/upload/route");

beforeEach(() => {
  h.user = me;
  fake.value = basic;
  fake.calls = 0;
  seed();
});

describe("handleUpload", () => {
  it("AC-3.1 csv creates a kind=upload document and a ready extraction with items", async () => {
    const r = await up("goals.csv", enc(CSV));
    expect(r.documentId).toBeTruthy();
    expect(r.extractionId).toBeTruthy();
    const [d] = listDocuments(getDb(), "u1");
    expect(d).toMatchObject({ kind: "upload", title: "goals.csv", grant_id: null, file_id: `upload:${sha("goals.csv").slice(0, 16)}` });
    expect(d.id).toBe(r.documentId);
    const rev = getReview(getDb(), "u1", r.documentId);
    expect(rev.items.length).toBeGreaterThan(0);
    const ex = getDb().prepare("SELECT id, status FROM doc_extractions WHERE document_id=?").all(r.documentId) as { id: string; status: string }[];
    expect(ex).toEqual([{ id: r.extractionId, status: "ready" }]);
  });

  it("AC-3.2 xlsx is parsed and extracted", async () => {
    const seen: string[] = [];
    const spy: DocAgent = async (req) => { seen.push(req.input); return { ok: true, value: basic }; };
    const r = await up("plan.xlsx", xlsx, spy);
    expect(r.extractionId).toBeTruthy();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen[0]).not.toContain("PK");
    expect(seen[0]).toContain("Finish thesis & submit");
    expect(seen[0]).toContain("2026-12-01");
    expect(listDocuments(getDb(), "u1")[0]).toMatchObject({ kind: "upload", title: "plan.xlsx" });
  });

  it.each([
    ["a pdf", "notes.pdf", enc("%PDF-1.4 hello")],
    ["an xlsx without PK magic", "fake.xlsx", enc("not a zip at all")],
    ["an empty file", "empty.csv", enc("")],
    ["a file over 5 MB", "big.csv", new Uint8Array(5 * 1024 * 1024 + 1).fill(97)],
    ["a file without extension", "README", enc(CSV)],
  ])("AC-3.2 rejects %s with a 400 and stores nothing", async (_l, name, bytes) => {
    const e = (await status(up(name, bytes))) as { status: number; message: string };
    expect(e.status).toBe(400);
    expect(e.message.length).toBeGreaterThan(5);
    expect(count("documents")).toBe(0);
    expect(nExtractions()).toBe(0);
  });

  it("AC-3.2 a file of exactly 5 MB is accepted", async () => {
    const bytes = new Uint8Array(5 * 1024 * 1024).fill(97);
    expect(await status(up("exact.csv", bytes))).toBeNull();
    expect(count("documents")).toBe(1);
  });

  it("AC-3.2 never stores file bytes: content_hash is the hash of extracted text and no column holds the file", async () => {
    await up("goals.csv", enc(CSV));
    await up("marker.csv", enc(`Goal,Due\n${MARK},June\n`));
    const all = JSON.stringify([
      getDb().prepare("SELECT * FROM documents").all(),
      getDb().prepare("SELECT * FROM doc_extractions").all(),
    ]);
    expect(all).not.toContain(MARK);
    expect(all).not.toContain("Goal,Due");
    const d = listDocuments(getDb(), "u1").find((x) => x.title === "goals.csv")!;
    expect(d.content_hash).toBe(sha(csvToText(CSV, "goals")));
    expect(JSON.stringify(d)).not.toContain("Run a 10k");
  });

  it("AC-3.3 the same file twice is unchanged: one document, no new extraction", async () => {
    const first = await up("goals.csv", enc(CSV));
    const n = nExtractions();
    const second = await up("goals.csv", enc(CSV));
    expect(second).toMatchObject({ documentId: first.documentId, unchanged: true });
    expect(second.extractionId).toBeUndefined();
    expect(count("documents")).toBe(1);
    expect(nExtractions()).toBe(n);
  });

  it("AC-3.3 changed content under the same filename yields a new extraction with diffed changes", async () => {
    const first = await up("goals.csv", enc(CSV));
    const second = await up("goals.csv", enc("Goal,Due\nRun a marathon,Sept\n"), agentChanged);
    expect(second.documentId).toBe(first.documentId);
    expect(second.unchanged).toBeFalsy();
    expect(second.extractionId).toBeTruthy();
    expect(second.extractionId).not.toBe(first.extractionId);
    expect(count("documents")).toBe(1);
    const changes = getReview(getDb(), "u1", first.documentId, { includeSame: true }).items.map((i) => i.change);
    expect(changes).toContain("changed");
    expect(changes).toContain("removed");
  });

  it("AC-3.4 another user's uploads never appear for this user, even with the same filename", async () => {
    const mine = await up("goals.csv", enc(CSV));
    const theirs = await up("goals.csv", enc("Goal,Due\nOther,Aug\n"), agent, "u2");
    expect(theirs.documentId).not.toBe(mine.documentId);
    expect(listDocuments(getDb(), "u1").map((d) => d.id)).toEqual([mine.documentId]);
    expect(listDocuments(getDb(), "u2").map((d) => d.id)).toEqual([theirs.documentId]);
    expect(() => getReview(getDb(), "u1", theirs.documentId)).toThrow();
  });

  it("AC-3.5 accepting an upload item creates the goal through adapter.ts", async () => {
    const r = await up("goals.csv", enc(CSV));
    expect(count("goals")).toBe(0);
    decide(getDb(), "u1", r.documentId, { acceptAllNew: true });
    expect(count("goals")).toBeGreaterThan(0);
    const g = getDb().prepare("SELECT notes FROM goals WHERE user_id='u1'").get() as { notes: string };
    expect(g.notes).toContain("From doc: goals.csv");
    expect(count("goals", "u2")).toBe(0);
  });

  it("AC-3.5 accepting an upload todo item creates the todo through adapter.ts", async () => {
    const r = await up("goals.csv", enc(CSV), agentTodo);
    expect(count("todos")).toBe(0);
    decide(getDb(), "u1", r.documentId, { acceptAllNew: true });
    expect(count("todos")).toBe(1);
    const t = getDb().prepare("SELECT title, explainer FROM todos WHERE user_id='u1'").get() as { title: string; explainer: string };
    expect(t).toMatchObject({ title: "Email advisor", explainer: "From goals.csv" });
    expect(count("todos", "u2")).toBe(0);
  });

  it("AC-3.4 deciding on another user's upload throws and leaves their items untouched", async () => {
    const theirs = await up("goals.csv", enc(CSV), agent, "u2");
    expect(() => decide(getDb(), "u1", theirs.documentId, { acceptAllNew: true })).toThrow();
    const rows = getDb().prepare("SELECT i.status FROM doc_items i JOIN documents d ON d.id = i.document_id WHERE d.user_id='u2'").all() as { status: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.status === "pending")).toBe(true);
    expect(count("goals", "u1")).toBe(0);
    expect(count("goals", "u2")).toBe(0);
  });
});

describe("POST /api/documents/upload", () => {
  const csvFile = () => new File([CSV], "goals.csv", { type: "text/csv" });

  it("AC-3.1 creates the upload document for a signed-in user with a good Origin", async () => {
    const { POST } = await route();
    const res = await POST(postFile(csvFile()));
    expect(res.status).toBeLessThan(300);
    const body = await res.json();
    expect(body.documentId).toBeTruthy();
    expect(listDocuments(getDb(), "u1")[0]).toMatchObject({ kind: "upload", title: "goals.csv" });
    expect(getReview(getDb(), "u1", body.documentId).items.length).toBeGreaterThan(0);
  });

  it("AC-3.1 bad or missing Origin gives 403 and does nothing", async () => {
    const { POST } = await route();
    expect((await POST(postFile(csvFile(), "https://evil.example.com"))).status).toBe(403);
    expect((await POST(postFile(csvFile(), null))).status).toBe(403);
    expect(count("documents")).toBe(0);
    expect(fake.calls).toBe(0);
  });

  it("AC-3.1 signed out gives 401", async () => {
    h.user = null;
    const { POST } = await route();
    expect((await POST(postFile(csvFile()))).status).toBe(401);
    expect(count("documents")).toBe(0);
  });

  it("AC-3.2 a pdf, empty file, or missing file field gives 400", async () => {
    const { POST } = await route();
    for (const f of [new File(["%PDF"], "a.pdf"), new File([], "e.csv"), null]) {
      const res = await POST(postFile(f));
      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
    }
    expect(count("documents")).toBe(0);
  });

  it("AC-3.2 an oversized Content-Length is refused with 400/413 without reading the body", async () => {
    const { POST } = await route();
    const req = postFile(csvFile());
    const read = vi.spyOn(req, "formData");
    const big = new Request(req.url, { method: "POST", headers: { origin: ORIGIN, "content-length": String(6 * 1024 * 1024) }, body: new FormData() });
    const bigRead = vi.spyOn(big, "formData");
    const res = await POST(big);
    expect([400, 413]).toContain(res.status);
    expect(bigRead).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(count("documents")).toBe(0);
    expect(fake.calls).toBe(0);
  });

  it("AC-3.3 posting the same file twice reports unchanged", async () => {
    const { POST } = await route();
    await POST(postFile(csvFile()));
    const res = await POST(postFile(csvFile()));
    expect((await res.json()).unchanged).toBe(true);
    expect(count("documents")).toBe(1);
    expect(nExtractions()).toBe(1);
  });

  it("AC-3.4 a second user's upload is separate from the first user's", async () => {
    const { POST } = await route();
    await POST(postFile(csvFile()));
    h.user = { ...me, id: "u2", email: "u2@x.test" };
    const res = await POST(postFile(csvFile()));
    expect(res.status).toBeLessThan(300);
    expect(count("documents", "u1")).toBe(1);
    expect(count("documents", "u2")).toBe(1);
  });
});
