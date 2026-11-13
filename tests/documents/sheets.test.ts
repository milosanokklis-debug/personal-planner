// @vitest-environment jsdom
process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");

import { copyFileSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb, migrate, openDb } from "@/lib/db";
import { addDocument, getDocument, listDocuments, upsertGrant } from "@/lib/documents/store";
import { csvToText } from "@/lib/documents/sheet";
import type { DocAgent } from "@/lib/documents/extract";
import metaPdf from "./fixtures/drive-meta-pdf.json";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
  requireUser: async () => h.user,
}));
vi.mock("@/lib/integrations/google/docs-tokens", () => ({
  getDocsAccessToken: async () => ({ ok: true, token: "tok", expiresAt: "2099-01-01T00:00:00.000Z" }),
}));
const extractSpy = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
vi.mock("@/lib/documents/extract", () => ({ extractDocument: extractSpy }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh() {}, push() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

const ORIGIN = "https://planner.example.com";
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = new Date("2026-03-10T12:00:00Z");
const agent: DocAgent = async () => ({ ok: true, value: {} });
const me = { id: "u1", email: "u1@x.test", name: "U1", picture: null };
const FID = "sheetAAAAAA1";
const FID_B = "fileBBBBBBBB2";
const SHEET_MIME = "application/vnd.google-apps.spreadsheet";
const metaSheet = { id: FID, name: "Budget", mimeType: SHEET_MIME, modifiedTime: "2026-03-05T09:00:00.000Z", webViewLink: `https://docs.google.com/spreadsheets/d/${FID}/edit` };
const metaDocOf = (id: string) => ({ id, name: "Plan", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-03-05T09:00:00.000Z", webViewLink: `https://docs.google.com/document/d/${id}/edit` });
const CSV = "Goal,Due\nRun 5k,June\nSave $500,July\n";

let calls: string[] = [];
function stubFetch(routes: Record<string, { status?: number; body?: unknown; text?: string }>) {
  calls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.includes(k));
    if (!key) return new Response("{}", { status: 500 });
    const r = routes[key];
    return r.text !== undefined ? new Response(r.text, { status: r.status ?? 200 }) : Response.json(r.body ?? {}, { status: r.status ?? 200 });
  });
}
const metaUrl = (id: string) => `/drive/v3/files/${id}?`;
const exportUrl = (id: string) => `/drive/v3/files/${id}/export`;
const postReq = (body: unknown) =>
  new Request(`${ORIGIN}/api/documents`, { method: "POST", headers: { "content-type": "application/json", origin: ORIGIN }, body: JSON.stringify(body) });

function seed() {
  const db = getDb();
  migrate(db);
  for (const t of ["doc_items", "doc_extractions", "goals", "documents", "doc_grants", "linked_accounts", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES(?,?,?,?,?,?,?)").run("u1", "g-u1", "u1@x.test", "N", "p", T0, T0);
  db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('acc-1','u1','google','x',?,?)").run(T0, T0);
  const g1 = upsertGrant(db, "u1", { linkedAccountId: "acc-1", scopes: "drive.file", accessTokenEnc: "a", refreshTokenEnc: "r", expiresAt: "2099-01-01T00:00:00.000Z" });
  return { db, g1 };
}

beforeEach(() => {
  h.user = me;
  extractSpy.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

describe("documents.kind migration", () => {
  it("AC-2.1 keeps rows, defaults kind to doc, cascades, and is idempotent", () => {
    const src = join(process.cwd(), "src/lib/db/migrations");
    const old = mkdtempSync(join(tmpdir(), "mig-old-"));
    for (const f of readdirSync(src)) if (f.endsWith(".sql") && !f.startsWith("goals-import-")) copyFileSync(join(src, f), join(old, f));
    const db = openDb(":memory:");
    migrate(db, old);
    db.prepare("INSERT INTO users(id,google_sub,email,name,picture,created_at,updated_at) VALUES('u','g','u@x.test','N','p',?,?)").run(T0, T0);
    db.prepare("INSERT INTO linked_accounts(id,user_id,provider,external_id,created_at,updated_at) VALUES('a','u','google','x',?,?)").run(T0, T0);
    db.prepare("INSERT INTO doc_grants(id,user_id,linked_account_id,scopes,access_token_enc) VALUES('g','u','a','s','t')").run();
    db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title) VALUES('d','u','g','f1','T')").run();
    db.prepare("INSERT INTO doc_extractions(id,document_id,status) VALUES('e','d','ready')").run();
    db.prepare("INSERT INTO doc_items(id,extraction_id,document_id,key,kind,change) VALUES('i','e','d','k','goal','new')").run();

    migrate(db);
    migrate(db);
    const row = db.prepare("SELECT kind, grant_id, title FROM documents WHERE id='d'").get() as { kind: string; grant_id: string; title: string };
    expect(row).toEqual({ kind: "doc", grant_id: "g", title: "T" });
    expect((db.prepare("SELECT COUNT(*) n FROM doc_extractions").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT COUNT(*) n FROM doc_items").get() as { n: number }).n).toBe(1);
    expect(() => db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,kind) VALUES('x','u',NULL,'f2','U','upload')").run()).not.toThrow();
    expect(() => db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,kind) VALUES('y','u','g','f3','U','bogus')").run()).toThrow();
    expect(() => db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,status) VALUES('z','u','g','f4','U','bogus')").run()).toThrow();
    db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,kind) VALUES('s1','u','g','f5','S','sheet')").run();
    db.prepare("DELETE FROM doc_grants WHERE id='g'").run();
    expect(db.prepare("SELECT id FROM documents WHERE grant_id='g'").all()).toEqual([]);
    expect(db.prepare("SELECT id FROM documents WHERE id IN ('d','s1')").all()).toEqual([]);
    expect(db.prepare("SELECT id FROM documents WHERE id='x'").all()).toHaveLength(1);
    db.prepare("DELETE FROM documents WHERE id='x'").run();
    expect((db.prepare("SELECT COUNT(*) n FROM doc_extractions").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) n FROM doc_items").get() as { n: number }).n).toBe(0);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  });
});

describe("POST /api/documents with sheets", () => {
  it("AC-2.2 stores a Google Sheet as kind=sheet, a Google Doc as kind=doc, and rejects a PDF", async () => {
    seed();
    const GDOC = "docBBBBBBBB4";
    stubFetch({ [metaUrl(FID)]: { body: metaSheet }, [metaUrl(FID_B)]: { body: metaPdf }, [metaUrl(GDOC)]: { body: metaDocOf(GDOC) } });
    const { POST } = await import("@/app/api/documents/route");
    const res = await POST(postReq({ accountId: "acc-1", fileIds: [FID, FID_B, GDOC] }));
    expect(res.status).toBeLessThan(300);
    const body = await res.json();
    expect(body.added).toHaveLength(2);
    expect(body.rejected).toEqual([expect.objectContaining({ fileId: FID_B })]);
    const docs = listDocuments(getDb(), "u1");
    expect(docs).toHaveLength(2);
    expect(docs.find((d) => d.file_id === FID)).toMatchObject({ kind: "sheet", title: "Budget" });
    expect(docs.find((d) => d.file_id === GDOC)).toMatchObject({ kind: "doc", title: "Plan" });
  });
});

describe("pollDocuments with kinds", () => {
  it("AC-2.3 sheet exports text/csv and extracts sheetToText output; doc stays text/plain", async () => {
    const { db, g1 } = seed();
    addDocument(db, "u1", { grantId: g1.id, fileId: FID, title: "Budget", modifiedTime: "2026-03-01T00:00:00.000Z", kind: "sheet" } as never);
    stubFetch({ [metaUrl(FID)]: { body: metaSheet }, [exportUrl(FID)]: { text: CSV } });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(r.extracted).toBe(1);
    expect(calls.filter((u) => u.includes(exportUrl(FID)) && u.includes("mimeType=text/csv"))).toHaveLength(1);
    expect(calls.some((u) => u.includes("mimeType=text/plain"))).toBe(false);
    expect(extractSpy).toHaveBeenCalledTimes(1);
    expect((extractSpy.mock.calls[0] as unknown[])[3]).toBe(csvToText(CSV));

    const DOCID = "docAAAAAAAA3";
    addDocument(db, "u1", { grantId: g1.id, fileId: DOCID, title: "Plan", modifiedTime: "2026-03-01T00:00:00.000Z" });
    stubFetch({ [metaUrl(DOCID)]: { body: metaDocOf(DOCID) }, [exportUrl(DOCID)]: { text: "hello" } });
    db.prepare("UPDATE documents SET status='lost' WHERE file_id=?").run(FID);
    extractSpy.mockClear();
    await pollDocuments(db, "u1", { agent, now: NOW });
    expect((extractSpy.mock.calls[0] as unknown[])[3]).toBe("hello");
    expect(calls.filter((u) => u.includes(exportUrl(DOCID)) && u.includes("mimeType=text/plain"))).toHaveLength(1);
  });

  it("AC-2.4 upload and autofill rows are skipped with no Drive call and no error; doc and sheet rows are still extracted", async () => {
    const { db, g1 } = seed();
    const DOCID = "docAAAAAAAA3";
    for (const [id, fid, kind] of [["dk", DOCID, "doc"], ["sk", FID, "sheet"]]) {
      db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,kind,modified_time) VALUES(?,?,?,?,?,?,?)").run(id, "u1", g1.id, fid, id, kind, "2026-03-01T00:00:00.000Z");
    }
    for (const [id, kind] of [["up", "upload"], ["af", "autofill"]]) {
      db.prepare("INSERT INTO documents(id,user_id,grant_id,file_id,title,kind) VALUES(?,?,NULL,?,?,?)").run(id, "u1", `file-${id}`, id, kind);
    }
    stubFetch({
      [metaUrl(FID)]: { body: metaSheet }, [exportUrl(FID)]: { text: CSV },
      [metaUrl(DOCID)]: { body: metaDocOf(DOCID) }, [exportUrl(DOCID)]: { text: "hello" },
    });
    const { pollDocuments } = await import("@/lib/documents/poll");
    const r = await pollDocuments(db, "u1", { agent, now: NOW });
    expect(calls.some((u) => u.includes("file-up") || u.includes("file-af"))).toBe(false);
    expect(r.errors).toBe(0);
    expect(r.extracted).toBe(2);
    expect(extractSpy).toHaveBeenCalledTimes(2);
    expect(getDocument(db, "u1", "up")!.status).toBe("active");
    expect(getDocument(db, "u1", "af")!.last_error).toBeNull();
  });
});

describe("Picker and copy", () => {
  it("AC-2.5 Picker mime list has docs and sheets; UI says docs and sheets", async () => {
    const mimes: string[] = [];
    const view = { setMimeTypes: (m: string) => (mimes.push(m), view), setFileIds: () => view };
    const builder: Record<string, unknown> = {};
    for (const k of ["addView", "enableFeature", "setOAuthToken", "setDeveloperKey", "setAppId", "setCallback"]) builder[k] = () => builder;
    builder.build = () => ({ setVisible() {} });
    const w = window as unknown as Record<string, unknown>;
    const saved = { gapi: w.gapi, google: w.google };
    Object.assign(w, {
      gapi: { load: (_: string, o: { callback: () => void }) => o.callback() },
      google: { picker: { PickerBuilder: function () { return builder; }, DocsView: function () { return view; }, ViewId: { DOCUMENTS: 1 }, Feature: { MULTISELECT_ENABLED: 1 }, Action: { PICKED: "picked" } } },
    });
    const spy = vi.spyOn(document.head, "appendChild").mockImplementation((n: Node) => { setTimeout(() => (n as HTMLScriptElement).onload?.(new Event("load")), 0); return n; });
    try {
      const { openPicker } = await import("@/components/documents/picker");
      await openPicker({ token: { accessToken: "a", developerKey: "k", appId: "i" }, onPicked: () => {} });
      const all = mimes.join(",");
      expect(all).toContain("application/vnd.google-apps.document");
      expect(all).toContain(SHEET_MIME);
      const { DocumentsView } = await import("@/components/documents/documents-view");
      render(createElement(DocumentsView, { accounts: [], documents: [] }));
      expect(document.body.textContent).toMatch(/docs and sheets/i);
    } finally {
      spy.mockRestore();
      cleanup();
      w.gapi = saved.gapi;
      w.google = saved.google;
      if (saved.gapi === undefined) delete w.gapi;
      if (saved.google === undefined) delete w.google;
    }
  });
});
