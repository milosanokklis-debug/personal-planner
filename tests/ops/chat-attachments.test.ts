import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opschatatt-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { saveAttachment } from "@/lib/attachments/store";

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const ORIGIN = "https://planner.example.com";
const ENV = { CONCIERGE_URL: "https://concierge.test", CONCIERGE_ACCESS_CLIENT_ID: "kid", CONCIERGE_ACCESS_CLIENT_SECRET: "ksecret", LOCAL_USER_EMAIL: "u1@x.test" };
const PDF = new TextEncoder().encode("%PDF-1.7 hello");
const C = { scope: "concierge", project: null } as const;
let delivered: { raw: string; body: Record<string, unknown> }[] = [];

const post = (body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/chat`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  for (const t of ["ops_attachments", "ops_chat_messages", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
  delivered = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(init?.body);
    const body = JSON.parse(raw);
    delivered.push({ raw, body });
    return new Response(JSON.stringify({ reply: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("concierge chat with attachments", () => {
  it("links the ids to the message and returns their metadata in POST and GET", async () => {
    const { POST, GET } = await import("@/app/api/ops/chat/route");
    const a = saveAttachment(db, "u1", { name: "report.pdf", bytes: PDF }, C);
    const res = await POST(post({ id: "m-1", text: "see file", attachments: [a.id] }));
    expect(res.status).toBe(200);
    const meta = { id: a.id, name: "report.pdf", size: PDF.length, mime: "application/pdf" };
    expect((await res.json()).message.attachments).toEqual([meta]);
    const list = (await (await GET(new Request(`${ORIGIN}/api/ops/chat`))).json()) as { messages: { id: string; attachments?: unknown }[] };
    expect(list.messages).toEqual([expect.objectContaining({ id: "m-1", attachments: [meta] })]);
    // a retry with the same id and attachments is fine and sends nothing again
    expect((await POST(post({ id: "m-1", text: "see file", attachments: [a.id] }))).status).toBe(200);
    expect(delivered).toHaveLength(1);
  });

  it("refuses another user's, another scope's, already-sent and malformed ids without storing the message", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const theirs = saveAttachment(db, "u2", { name: "a.pdf", bytes: PDF }, C);
    const project = saveAttachment(db, "u1", { name: "a.pdf", bytes: PDF }, { scope: "project", project: "owner/a" });
    const sent = saveAttachment(db, "u1", { name: "a.pdf", bytes: PDF }, C);
    expect((await POST(post({ id: "m-0", text: "x", attachments: [sent.id] }))).status).toBe(200);
    expect((await POST(post({ id: "m-1", text: "x", attachments: [theirs.id] }))).status).toBe(404);
    expect((await POST(post({ id: "m-2", text: "x", attachments: [project.id] }))).status).toBe(403);
    expect((await POST(post({ id: "m-3", text: "x", attachments: [sent.id] }))).status).toBe(409);
    expect((await POST(post({ id: "m-4", text: "x", attachments: ["../etc"] }))).status).toBe(400);
    expect(db.prepare("SELECT id FROM ops_chat_messages ORDER BY id").all()).toEqual([{ id: "m-0" }]);
  });

  it("unlinks the files when the message id belongs to another user", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    db.prepare("INSERT INTO ops_chat_messages(id,user_id,conversation_id,text) VALUES('taken','u2','owner','hi')").run();
    const a = saveAttachment(db, "u1", { name: "a.pdf", bytes: PDF }, C);
    expect((await POST(post({ id: "taken", text: "x", attachments: [a.id] }))).status).toBe(409);
    expect(db.prepare("SELECT message_id FROM ops_attachments WHERE id=?").get(a.id)).toEqual({ message_id: null });
  });

  it("[shared chat.ts] the concierge gets the text plus a names-and-sizes note on the first send; stored text is unchanged", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const a = saveAttachment(db, "u1", { name: "report.pdf", bytes: PDF }, C);
    const b = saveAttachment(db, "u1", { name: "notes.txt", bytes: new TextEncoder().encode("x".repeat(300 * 1024)) }, C);
    expect((await POST(post({ id: "m-1", text: "Look at these", attachments: [a.id, b.id] }))).status).toBe(200);
    expect(delivered).toHaveLength(1);
    expect(delivered[0].body.text).toBe(`Look at these\n[Attachments: report.pdf (${PDF.length} B), notes.txt (300 KB)]`);
    expect(delivered[0].raw).not.toContain(a.id);
    expect(db.prepare("SELECT text FROM ops_chat_messages WHERE id='m-1'").get()).toEqual({ text: "Look at these" });
  });

  it("[shared chat.ts] accepts an attachment-only message; empty text without files is still 400", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const a = saveAttachment(db, "u1", { name: "photo.pdf", bytes: PDF }, C);
    expect((await POST(post({ id: "m-1", text: "  ", attachments: [a.id] }))).status).toBe(200);
    expect(delivered[0].body.text).toBe(`[Attachments: photo.pdf (${PDF.length} B)]`);
    expect((await POST(post({ id: "m-2", text: "", attachments: [] }))).status).toBe(400);
  });

  it("[shared chat.ts] the body stays under 64 KB with the longest text and 10 longest names", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const ids = Array.from({ length: 10 }, (_, i) => saveAttachment(db, "u1", { name: `${String(i).repeat(200)}履歴書.pdf`, bytes: PDF }, C).id);
    expect((await POST(post({ id: "m-1", text: "é".repeat(4000), attachments: ids }))).status).toBe(200);
    expect(Buffer.byteLength(delivered[0].raw)).toBeLessThan(64 * 1024);
    expect(String(delivered[0].body.text)).toMatch(/\+\d+ more\]$/);
  });
});
