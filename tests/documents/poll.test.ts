process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate } from "@/lib/db";
import { addDocument, createExtraction, getDocument, getGrant, latestExtraction, listDocuments, setGrantStatus, upsertGrant } from "@/lib/documents/store";
import type { DocAgent } from "@/lib/documents/extract";
import metaDoc from "./fixtures/drive-meta-doc.json";
import metaPdf from "./fixtures/drive-meta-pdf.json";
import metaChanged from "./fixtures/drive-meta-doc-changed.json";
import drive404 from "./fixtures/drive-404.json";

const text = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

const h = vi.hoisted(() => ({
  user: null as null | { id: string; email: string; name: string | null; picture: string | null },
  tokenOk: true,
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => h.user,
}));
vi.mock("@/lib/integrations/google/docs-tokens", () => ({
  getDocsAccessToken: async () =>
    h.tokenOk ? { ok: true, token: "tok", expiresAt: "2099-01-01T00:00:00.000Z" } : { ok: false, reason: "reauth" },
}));
const extractSpy = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("@/lib/documents/extract", () => ({ extractDocument: extractSpy }));

const ORIGIN = "https://planner.example.com";
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = new Date("2026-03-10T12:00:00Z");
const agent: DocAgent = async () => ({ ok: true, value: {} });
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const FID = "fileAAAAAAAA1";
const FID_B = "fileBBBBBBBB2";

type Routes = Record<string, { status?: number; body?: unknown; text?: string }>;
let calls: string[] = [];
function stubFetch(routes: Routes) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return new Response("{}", { status: 500 });
    const r = routes[key];
    return r.text !== undefined
      ? new Response(r.text, { status: r.status ?? 200 })
      : Response.json(r.body ?? {}, { status: r.status ?? 200 });
  });
}
const metaUrl = (id: string) => `/drive/v3/files/${id}?`;
const exportUrl = (id: string) => `/drive/v3/files/${id}/export`;

const postReq = (body: unknown, origin: string | null = ORIGIN) =>
  new Request(`${ORIGIN}/api/documents`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(origin ? { origin } : {}) },
    body: JSON.stringify(body),
  });
const delReq = (id: string) =>
  new Request(`${ORIGIN}/api/documents/${id}`, { method: "DELETE", headers: { origin: ORIGIN } });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

function seed() {
  const db = getDb();
  migrate(db);
  for (const t of ["doc_items", "doc_extractions", "goals", "documents", "doc_grants", "linked_accounts", "users"]) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  for (const [u, acc] of [["u1", "acc-1"], ["u2", "acc-2"]]) {
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)")
      .run(u, `g-${u}`, `${u}@x.test`, "N", "p", T0, T0);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES(?,?,'google','x',?,?)")
      .run(acc, u, T0, T0);
  }
  const grant = (u: string, acc: string) =>
    upsertGrant(db, u, { linkedAccountId: acc, scopes: "drive.file", accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
  return { db, g1: grant("u1", "acc-1"), g2: grant("u2", "acc-2") };
}

beforeEach(() => {
  h.user = me;
  h.tokenOk = true;
  extractSpy.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /api/documents", () => {
  it("AC-3.1 stores Google Docs, rejects other mime types", async () => {
    seed();
    stubFetch({ [metaUrl(FID)]: { body: metaDoc }, [metaUrl(FID_B)]: { body: metaPdf } });
    const { POST } = await import("@/app/api/documents/route");
    const res = await POST(postReq({ accountId: "acc-1", fileIds: [FID, FID_B] }));
    expect(res.status).toBeLessThan(300);
    const body = await res.json();
    expect(body.added).toHaveLength(1);
    expect(body.rejected).toEqual([expect.objectContaining({ fileId: FID_B, reason: expect.any(String) })]);
    const docs = listDocuments(getDb(), "u1");
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ file_id: FID, title: "Spring Plan", web_url: metaDoc.webViewLink, modified_time: null });
    expect(calls.some((u) => u.includes("supportsAllDrives=true") && u.includes("fields="))).toBe(true);
  });

  it("AC-3.1 invalid file id is 400", async () => {
    seed();
    stubFetch({});
    const { POST } = await import("@/app/api/documents/route");
    const res = await POST(postReq({ accountId: "acc-1", fileIds: ["short"] }));
    expect(res.status).toBe(400);
    expect(listDocuments(getDb(), "u1")).toHaveLength(0);
  });

  it("AC-3.1 bad Origin is 403", async () => {
    seed();
    stubFetch({});
    const { POST } = await import("@/app/api/documents/route");
    const res = await POST(postReq({ accountId: "acc-1", fileIds: [FID] }, "https://evil.example.com"));
    expect(res.status).toBe(403);
    expect(listDocuments(getDb(), "u1")).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });

  it("AC-3.1 no grant for the account is 404 needsConnect", async () => {
    const { db } = seed();
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('acc-3','u1','google','y',?,?)").run(T0, T0);
    stubFetch({});
    const { POST } = await import("@/app/api/documents/route");
    const res = await POST(postReq({ accountId: "acc-3", fileIds: [FID] }));
    expect(res.status).toBe(404);
    expect((await res.json()).needsConnect).toBe(true);
  });
});

describe("pollDocuments", () => {
  const withDoc = (modified: string | null, hash: string | null = null) => {
    const { db, g1 } = seed();
    const d = addDocument(db, "u1", { grantId: g1.id, fileId: FID, title: "Spring Plan", modifiedTime: modified });
    if (hash) db.prepare("UPDATE documents SET content_hash=? WHERE id=?").run(hash, d.id);
    return { db, d };
  };

  it("AC-3.2 unchanged modifiedTime skips export and extraction", async () => {
    const { db } = withDoc(metaDoc.modifiedTime);
    stubFetch({ [metaUrl(FID)]: { body: metaDoc } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r.skipped).toBe(1);
    expect(calls.some((u) => u.includes(metaUrl(FID)))).toBe(true);
    expect(calls.some((u) => u.includes("/export"))).toBe(false);
    expect(extractSpy).not.toHaveBeenCalled();
  });

  it("AC-3.3 changed modifiedTime exports once and extracts the new text", async () => {
    const { db, d } = withDoc(metaDoc.modifiedTime, sha(text("doc-v1.txt")));
    stubFetch({ [metaUrl(FID)]: { body: metaChanged }, [exportUrl(FID)]: { text: text("doc-v2.txt") } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(calls.filter((u) => u.includes(exportUrl(FID)) && u.includes("mimeType=text/plain"))).toHaveLength(1);
    expect(extractSpy).toHaveBeenCalledTimes(1);
    const args = extractSpy.mock.calls[0] as unknown[];
    expect(args[3]).toBe(text("doc-v2.txt"));
    expect(r.extracted).toBe(1);
    const opts = args[4] as { contentHash: string; modifiedTime: string };
    expect(opts.contentHash).toBe(sha(text("doc-v2.txt")));
    expect(opts.modifiedTime).toBe(metaChanged.modifiedTime);
    const row = getDocument(db, "u1", d.id)!;
    expect(row.content_hash).toBe(sha(text("doc-v2.txt")));
    expect(row.modified_time).toBe(metaChanged.modifiedTime);
    expect(row.last_checked_at).toBe(NOW.toISOString());
  });

  it("AC-3.3 same content hash only updates modified_time", async () => {
    const { db, d } = withDoc(metaDoc.modifiedTime, sha(text("doc-v1.txt")));
    stubFetch({ [metaUrl(FID)]: { body: metaChanged }, [exportUrl(FID)]: { text: text("doc-v1.txt") } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    await pollDocuments(db, "u1", { agent, now: NOW });
    expect(calls.filter((u) => u.includes(exportUrl(FID)))).toHaveLength(1);
    expect(extractSpy).not.toHaveBeenCalled();
    const row = getDocument(db, "u1", d.id)!;
    expect(row.content_hash).toBe(sha(text("doc-v1.txt")));
    expect(row.modified_time).toBe(metaChanged.modifiedTime);
  });

  it("AC-3.4 files.get 404 marks the doc lost without throwing", async () => {
    const { db, d } = withDoc(metaDoc.modifiedTime);
    stubFetch({ [metaUrl(FID)]: { status: 404, body: drive404 } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(getDocument(db, "u1", d.id)!.status).toBe("lost");
    expect(r.lost).toBe(1);
  });

  it("AC-3.4 files.get 403 marks the doc lost", async () => {
    const { db, d } = withDoc(metaDoc.modifiedTime);
    stubFetch({ [metaUrl(FID)]: { status: 403, body: { error: { code: 403, message: "forbidden" } } } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(getDocument(db, "u1", d.id)!.status).toBe("lost");
    expect(r.lost).toBe(1);
  });

  it("exportSizeLimitExceeded keeps the doc active and records a failed extraction", async () => {
    const { db, d } = withDoc(null);
    stubFetch({
      [metaUrl(FID)]: { body: metaDoc },
      [exportUrl(FID)]: { status: 403, body: { error: { errors: [{ reason: "exportSizeLimitExceeded" }] } } },
    });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(getDocument(db, "u1", d.id)!.status).not.toBe("lost");
    expect(r.lost).toBe(0);
    expect(r.errors).toBe(1);
    expect(latestExtraction(db, "u1", d.id)?.status).toBe("failed");
  });

  it("AC-3.4 grant in reauth is skipped and counted as an error", async () => {
    const { db, d } = withDoc(metaDoc.modifiedTime);
    setGrantStatus(db, "u1", getGrant(db, "u1", "acc-1")!.id, "reauth");
    h.tokenOk = true; // skip must come from grant.status, not the token
    stubFetch({});
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r.errors).toBeGreaterThanOrEqual(1);
    expect(calls).toHaveLength(0);
    expect(getDocument(db, "u1", d.id)).toBeDefined();
  });

  it("AC-3.4 network failure never throws", async () => {
    const { db } = withDoc(null);
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r.errors).toBeGreaterThanOrEqual(1);
  });
});

describe("DELETE /api/documents/[id]", () => {
  it("AC-3.5 another user's document is 404 and survives", async () => {
    const { db, g2 } = seed();
    const other = addDocument(db, "u2", { grantId: g2.id, fileId: FID, title: "Theirs" });
    const { DELETE } = await import("@/app/api/documents/[id]/route");
    const res = await DELETE(delReq(other.id), ctx(other.id));
    expect(res.status).toBe(404);
    expect(getDocument(db, "u2", other.id)).toBeDefined();
  });

  it("AC-3.5 own document is removed", async () => {
    const { db, g1 } = seed();
    const mine = addDocument(db, "u1", { grantId: g1.id, fileId: FID, title: "Mine" });
    db.prepare("INSERT INTO goals(id,user_id,kind,title) VALUES('goal-1','u1','personal','Run')").run();
    const ex = createExtraction(db, "u1", mine.id, {
      status: "ready",
      items: [{ key: "k", kind: "goal", payload: {}, change: "new" }],
    });
    db.prepare("UPDATE doc_items SET status='accepted', target_kind='goal', target_id='goal-1' WHERE extraction_id=?").run(ex.id);
    const { DELETE } = await import("@/app/api/documents/[id]/route");
    const res = await DELETE(delReq(mine.id), ctx(mine.id));
    expect(res.status).toBeLessThan(300);
    expect(getDocument(db, "u1", mine.id)).toBeUndefined();
    expect(db.prepare("SELECT 1 FROM goals WHERE id='goal-1'").get()).toBeDefined();
    expect(db.prepare("SELECT COUNT(*) c FROM doc_items WHERE document_id=?").get(mine.id)).toEqual({ c: 0 });
  });
});

describe("pollDocuments export too large", () => {
  it("adopts the Drive modifiedTime so a second poll adds no failed row", async () => {
    const { db, g1 } = seed();
    const d = addDocument(db, "u1", { grantId: g1.id, fileId: FID, title: "Spring Plan", modifiedTime: null });
    stubFetch({
      [metaUrl(FID)]: { body: metaDoc },
      [exportUrl(FID)]: { status: 403, body: { error: { errors: [{ reason: "exportSizeLimitExceeded" }] } } },
    });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r1 = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r1.errors).toBe(1);
    expect(getDocument(db, "u1", d.id)!.modified_time).toBe(metaDoc.modifiedTime);
    calls = [];
    const r2 = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r2.skipped).toBe(1);
    expect(r2.errors).toBe(0);
    expect(calls.some((u) => u.includes(exportUrl(FID)))).toBe(false);
    expect(db.prepare("SELECT COUNT(*) c FROM doc_extractions WHERE document_id=?").get(d.id)).toEqual({ c: 1 });
  });
});
