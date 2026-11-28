import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
const DIR = mkdtempSync(join(tmpdir(), "opsattach-"));
process.env.DATABASE_PATH = join(DIR, "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { MAX_ATTACHMENT_BYTES, clientCheck, disposition, humanSize, sanitizeName, validateAttachmentIds } from "@/lib/attachments/shared";
import {
  AttachmentError, attachmentNote, checkType, deleteAttachment, getAttachment, linkToMessage, listForMessages, saveAttachment, sweepAttachments,
} from "@/lib/attachments/store";

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const ORIGIN = "https://planner.example.com";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const PDF = new TextEncoder().encode("%PDF-1.7\n...");
const txt = (s: string) => new TextEncoder().encode(s);
const C = { scope: "concierge", project: null } as const;
const A = { scope: "project", project: "owner/a" } as const;
const B = { scope: "project", project: "owner/b" } as const;

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  db.prepare("DELETE FROM ops_attachments").run();
  db.prepare("DELETE FROM users").run();
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});

describe("migration", () => {
  it("runs on a fresh in-memory db and again without error", async () => {
    const { openDb, migrate } = await import("@/lib/db");
    const m = openDb(":memory:");
    migrate(m);
    m.exec(readSql());
    m.exec(readSql());
    expect(() => m.prepare("INSERT INTO ops_attachments(id,user_id,scope,name,mime,size,sha256) VALUES('x','nobody','project','a','b',1,'c')").run()).toThrow();
    m.close();
  });
});
function readSql() {
  return readFileSync(join(process.cwd(), "src/lib/db/migrations/ops-0007-attachments.sql"), "utf8");
}

describe("sanitizeName", () => {
  it("strips path parts and traversal", () => {
    expect(sanitizeName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeName("..\\..\\win.ini")).toBe("win.ini");
    expect(sanitizeName("a..b.txt")).toBe("a.b.txt");
    expect(sanitizeName("..")).toBe("file");
  });
  it("strips control, bidi and reserved characters and collapses whitespace", () => {
    expect(sanitizeName("re\u0000po\u0007rt\n.pdf")).toBe("report.pdf");
    expect(sanitizeName("evil‮fdp.exe.txt")).toBe("evilfdp.exe.txt");
    expect(sanitizeName('a<b>:"c|d?*.md')).toBe("abcd.md");
    expect(sanitizeName("  my    notes  .txt ")).toBe("my notes .txt");
  });
  it("keeps unicode, caps at 120 characters keeping the extension, falls back to file", () => {
    expect(sanitizeName("résumé 履歴書.pdf")).toBe("résumé 履歴書.pdf");
    const long = sanitizeName(`${"é".repeat(300)}.docx`);
    expect(Array.from(long)).toHaveLength(120);
    expect(long.endsWith(".docx")).toBe(true);
    expect(sanitizeName("")).toBe("file");
    expect(sanitizeName("\u0001\u0002")).toBe("file");
  });
});

describe("type and size checks", () => {
  it("accepts allowlisted types whose bytes match", () => {
    expect(checkType("a.png", PNG)).toBe("image/png");
    expect(checkType("a.pdf", PDF)).toBe("application/pdf");
    expect(checkType("a.JPEG", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(checkType("a.gif", txt("GIF89a..."))).toBe("image/gif");
    expect(checkType("a.webp", txt("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(checkType("a.csv", txt("a,b\n1,2"))).toBe("text/csv");
    expect(checkType("a.json", txt('{"a":1}'))).toBe("application/json");
    expect(checkType("a.xlsx", new Uint8Array([0x50, 0x4b, 3, 4, ...txt("xl/workbook.xml")]))).toMatch(/spreadsheetml/);
    expect(checkType("a.docx", new Uint8Array([0x50, 0x4b, 3, 4, ...txt("word/document.xml")]))).toMatch(/wordprocessingml/);
  });
  it("rejects other types and spoofed extensions with 415", () => {
    for (const [n, b] of [["a.svg", txt("<svg/>")], ["a.html", txt("<p>")], ["a.exe", PNG], ["noext", PNG]] as const) {
      expect(() => checkType(n, b)).toThrow(AttachmentError);
    }
    const spoof = (n: string, b: Uint8Array) => { try { checkType(n, b); return 0; } catch (e) { return (e as AttachmentError).status; } };
    expect(spoof("a.png", txt("<html>"))).toBe(415);
    expect(spoof("a.pdf", PNG)).toBe(415);
    expect(spoof("a.txt", PNG)).toBe(415); // binary as text
    expect(spoof("a.json", txt("{nope"))).toBe(415);
    expect(spoof("a.docx", new Uint8Array([0x50, 0x4b, 3, 4, ...txt("xl/x")]))).toBe(415);
  });
  it("accepts exactly 5 MB and rejects 5 MB + 1 byte and empty files", () => {
    const big = new Uint8Array(MAX_ATTACHMENT_BYTES).fill(0x61);
    expect(saveAttachment(db, "u1", { name: "big.txt", bytes: big }, C).size).toBe(MAX_ATTACHMENT_BYTES);
    const over = new Uint8Array(MAX_ATTACHMENT_BYTES + 1).fill(0x61);
    expect(() => saveAttachment(db, "u1", { name: "big.txt", bytes: over }, C)).toThrow(/too large \(max 5 MB\)/);
    expect(() => saveAttachment(db, "u1", { name: "e.txt", bytes: new Uint8Array() }, C)).toThrow(/empty/);
  });
  it("client check names the file", () => {
    expect(clientCheck({ name: "x.zip", size: 10 })).toMatch(/^"x.zip" can't be attached/);
    expect(clientCheck({ name: "x.png", size: MAX_ATTACHMENT_BYTES + 1 })).toBe('"x.png" is too large (max 5 MB).');
    expect(clientCheck({ name: "x.png", size: MAX_ATTACHMENT_BYTES })).toBeNull();
    expect(humanSize(300 * 1024)).toBe("300 KB");
    expect(humanSize(1.25 * 1024 * 1024)).toBe("1.3 MB");
    expect(validateAttachmentIds(["../x"]).ok).toBe(false);
    expect(validateAttachmentIds(Array.from({ length: 11 }, (_, i) => i.toString(16).padStart(32, "0"))).ok).toBe(false);
  });
});

describe("storage, ownership and scope", () => {
  it("stores under <data dir>/attachments/<user>/<random id>, never the user's name", () => {
    const a = saveAttachment(db, "u1", { name: "../../evil.png", bytes: PNG }, C);
    expect(a.name).toBe("evil.png");
    expect(a.id).toMatch(/^[a-f0-9]{32}$/);
    expect(readdirSync(join(DIR, "attachments", "u1"))).toContain(a.id);
    expect(getAttachment(db, "u1", a.id)?.bytes.equals(Buffer.from(PNG))).toBe(true);
  });
  it("denies another user's id", () => {
    const a = saveAttachment(db, "u1", { name: "a.png", bytes: PNG }, C);
    expect(getAttachment(db, "u2", a.id)).toBeNull();
    expect(deleteAttachment(db, "u2", a.id)).toBe("not_found");
    expect(() => linkToMessage(db, "u2", [a.id], "m1", C)).toThrow(AttachmentError);
  });
  it("refuses cross-project and cross-scope links, and a second message; re-linking the same message is a no-op", () => {
    const a = saveAttachment(db, "u1", { name: "a.png", bytes: PNG }, A);
    const err = (f: () => void) => { try { f(); return 0; } catch (e) { return (e as AttachmentError).status; } };
    expect(err(() => linkToMessage(db, "u1", [a.id], "m1", B))).toBe(403);
    expect(err(() => linkToMessage(db, "u1", [a.id], "m1", C))).toBe(403);
    linkToMessage(db, "u1", [a.id], "m1", A);
    linkToMessage(db, "u1", [a.id], "m1", A);
    expect(err(() => linkToMessage(db, "u1", [a.id], "m2", A))).toBe(409);
    expect(listForMessages(db, "u1", ["m1"], A).get("m1")?.map((x) => x.id)).toEqual([a.id]);
    expect(listForMessages(db, "u1", ["m1"], B).size).toBe(0);
    expect(deleteAttachment(db, "u1", a.id)).toBe("linked");
  });
  it("builds a short names-and-sizes note", () => {
    const a = saveAttachment(db, "u1", { name: "report.pdf", bytes: PDF }, C);
    const b = saveAttachment(db, "u1", { name: "photo.png", bytes: PNG }, C);
    linkToMessage(db, "u1", [a.id, b.id], "m1", C);
    expect(attachmentNote(db, "u1", "m1", C)).toBe(`[Attachments: report.pdf (${PDF.length} B), photo.png (${PNG.length} B)]`);
    expect(attachmentNote(db, "u1", "nothing", C)).toBe("");
  });
  it("sweeps unlinked uploads older than a day and files without a row", () => {
    const old = saveAttachment(db, "u1", { name: "a.png", bytes: PNG }, C, new Date(Date.now() - 2 * 86_400_000));
    const kept = saveAttachment(db, "u1", { name: "b.png", bytes: PNG }, C, new Date(Date.now() - 2 * 86_400_000));
    linkToMessage(db, "u1", [kept.id], "m1", C);
    mkdirSync(join(DIR, "attachments", "gone"), { recursive: true });
    const orphan = join(DIR, "attachments", "gone", "f".repeat(32));
    writeFileSync(orphan, "x");
    utimesSync(orphan, new Date(Date.now() - 2 * 3_600_000), new Date(Date.now() - 2 * 3_600_000));
    sweepAttachments(db);
    expect(getAttachment(db, "u1", old.id)).toBeNull();
    expect(existsSync(join(DIR, "attachments", "u1", old.id))).toBe(false);
    expect(getAttachment(db, "u1", kept.id)).not.toBeNull();
    expect(existsSync(orphan)).toBe(false);
  });
});

describe("routes", () => {
  const upload = (file: Blob | null, name: string, fields: Record<string, string> = { scope: "concierge" }, origin = ORIGIN) => {
    const fd = new FormData();
    if (file) fd.set("file", file, name);
    for (const [k, v] of Object.entries(fields)) fd.set(k, v);
    return new Request(`${ORIGIN}/api/attachments`, { method: "POST", headers: { origin }, body: fd });
  };
  const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

  it("POST stores a valid file and returns its metadata", async () => {
    const { POST } = await import("@/app/api/attachments/route");
    const res = await POST(upload(new Blob([PNG]), "shot.png"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "shot.png", size: PNG.length, mime: "image/png" });
  });
  it("POST answers 413 for a file over 5 MB, 415 for a bad type, 400 for empty or bad scope, 403 for a foreign origin", async () => {
    const { POST } = await import("@/app/api/attachments/route");
    const r413 = await POST(upload(new Blob([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)]), "big.png"));
    expect(r413.status).toBe(413);
    expect((await r413.json()).error).toBe("That file is too large (max 5 MB).");
    const r415 = await POST(upload(new Blob(["<svg/>"]), "x.svg"));
    expect(r415.status).toBe(415);
    expect((await r415.json()).error).toMatch(/can be attached/);
    expect((await POST(upload(new Blob(["<html>"]), "x.png"))).status).toBe(415);
    expect((await POST(upload(new Blob([]), "x.txt"))).status).toBe(400);
    expect((await POST(upload(new Blob(["hi"]), "x.txt", { scope: "project" }))).status).toBe(400);
    expect((await POST(upload(new Blob(["hi"]), "x.txt", { scope: "concierge" }, "https://evil.test"))).status).toBe(403);
    expect(db.prepare("SELECT COUNT(*) n FROM ops_attachments").get()).toEqual({ n: 0 });
  });
  it("GET serves the owner a forced, nosniff, no-store download; another user gets 404", async () => {
    const { GET, DELETE } = await import("@/app/api/attachments/[id]/route");
    const a = saveAttachment(db, "u1", { name: "résumé (1).pdf", bytes: PDF }, C);
    const res = await GET(new Request(`${ORIGIN}/api/attachments/${a.id}`), ctx(a.id));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toBe(`attachment; filename="r_sum_ (1).pdf"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%281%29.pdf`);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF);
    h.user = { id: "u2", email: "u2@x.test", name: null, picture: null };
    expect((await GET(new Request(`${ORIGIN}/api/attachments/${a.id}`), ctx(a.id))).status).toBe(404);
    const del = (origin = ORIGIN) => DELETE(new Request(`${ORIGIN}/api/attachments/${a.id}`, { method: "DELETE", headers: { origin } }), ctx(a.id));
    expect((await del()).status).toBe(404);
    h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
    expect((await del("https://evil.test")).status).toBe(403);
    expect((await del()).status).toBe(200);
    expect(getAttachment(db, "u1", a.id)).toBeNull();
  });
  it("disposition never lets a name break out of the header", () => {
    expect(disposition('a";\r\nX: y.txt')).not.toMatch(/[\r\n]/);
    expect(disposition('a".txt').split('"').length).toBe(3);
  });
});
