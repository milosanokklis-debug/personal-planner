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
/** What the mocked concierge answers next (default {reply: "ok"}); a function may throw to look unreachable. */
let answer: (body: Record<string, unknown>) => unknown = () => ({ reply: "ok" });
const png = (fill: number, n = 64) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Array(n).fill(fill)]);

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
  for (const t of ["ops_attachment_jobs", "ops_attachments", "ops_chat_messages", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  answer = () => ({ reply: "ok" });
  for (const u of ["u1", "u2"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
  delivered = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = String(init?.body);
    const body = JSON.parse(raw);
    delivered.push({ raw, body });
    return new Response(JSON.stringify(answer(body)), { status: 200, headers: { "content-type": "application/json" } });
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
    // Non-images go as metadata only, never their bytes.
    expect(delivered[0].body.attachments).toEqual([
      { id: a.id, name: "report.pdf", mime: "application/pdf", size: PDF.length },
      { id: b.id, name: "notes.txt", mime: "text/plain", size: 300 * 1024 },
    ]);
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

  it("[shared chat.ts] an uploaded PNG goes to the concierge as base64 data equal to the file; the note is still there", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const bytes = png(7);
    const img = saveAttachment(db, "u1", { name: "screen.png", bytes }, C);
    const doc = saveAttachment(db, "u1", { name: "report.pdf", bytes: PDF }, C);
    expect((await POST(post({ id: "m-1", text: "look", attachments: [img.id, doc.id] }))).status).toBe(200);
    const [sentImg, sentDoc] = delivered[0].body.attachments as Record<string, unknown>[];
    expect(sentImg).toEqual({ id: img.id, name: "screen.png", mime: "image/png", size: bytes.length, data: Buffer.from(bytes).toString("base64") });
    expect(sentDoc).not.toHaveProperty("data");
    expect(delivered[0].body.text).toBe(`look\n[Attachments: screen.png (${bytes.length} B), report.pdf (${PDF.length} B)]`);
  });

  it("[shared chat.ts] at most 4 images carry data; the rest go as metadata", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const ids = Array.from({ length: 5 }, (_, i) => saveAttachment(db, "u1", { name: `s${i}.png`, bytes: png(i) }, C).id);
    expect((await POST(post({ id: "m-1", text: "five", attachments: ids }))).status).toBe(200);
    const sent = delivered[0].body.attachments as Record<string, unknown>[];
    expect(sent.map((f) => "data" in f)).toEqual([true, true, true, true, false]);
  });

  it("[shared chat.ts] the concierge's attach is recorded in ops_attachment_jobs; foreign, unsent and bad entries are ignored", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const mine = saveAttachment(db, "u1", { name: "screen.png", bytes: png(1) }, C);
    const theirs = saveAttachment(db, "u2", { name: "x.png", bytes: png(2) }, C);
    const unsent = saveAttachment(db, "u1", { name: "y.png", bytes: png(3) }, C);
    const project = saveAttachment(db, "u1", { name: "z.pdf", bytes: PDF }, { scope: "project", project: "owner/a" });
    answer = () => ({
      reply: 'Attached screen.png to job "Fix" (j-1).',
      attach: [
        { attachment_id: mine.id, job_id: "j-1" },
        { attachment_id: theirs.id, job_id: "j-1" },
        { attachment_id: unsent.id, job_id: "j-1" },
        { attachment_id: project.id, job_id: "j-1" },
        { attachment_id: mine.id, job_id: "../../etc" },
        { attachment_id: "nope", job_id: "j-1" },
        { attachment_id: mine.id, job_id: "j-1" },
      ],
    });
    expect((await POST(post({ id: "m-1", text: "attach it", attachments: [mine.id] }))).status).toBe(200);
    expect(db.prepare("SELECT attachment_id, job_id FROM ops_attachment_jobs").all()).toEqual([{ attachment_id: mine.id, job_id: "j-1" }]);
  });

  it("[shared chat.ts] a queued message delivered later still sends its image and records the attach", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const { flushUser } = await import("@/lib/ops/chat");
    const bytes = png(9);
    const img = saveAttachment(db, "u1", { name: "screen.png", bytes }, C);
    answer = () => {
      throw new TypeError("fetch failed");
    };
    vi.stubGlobal("fetch", async (_input: RequestInfo | URL, init?: RequestInit) => {
      const raw = String(init?.body);
      const body = JSON.parse(raw);
      delivered.push({ raw, body });
      return new Response(JSON.stringify(answer(body)), { status: 200, headers: { "content-type": "application/json" } });
    });
    expect((await POST(post({ id: "m-1", text: "later", attachments: [img.id] }))).status).toBe(202);
    answer = () => ({ reply: "done", attach: [{ attachment_id: img.id, job_id: "j-7" }] });
    await flushUser(db, "u1");
    expect((delivered.at(-1)!.body.attachments as Record<string, unknown>[])[0].data).toBe(Buffer.from(bytes).toString("base64"));
    expect(db.prepare("SELECT state FROM ops_chat_messages WHERE id='m-1'").get()).toEqual({ state: "sent" });
    expect(db.prepare("SELECT job_id FROM ops_attachment_jobs WHERE attachment_id=?").get(img.id)).toEqual({ job_id: "j-7" });
  });

  it("the attachment-jobs migration is safe to run twice, and deleting the file removes its links", async () => {
    const { readFileSync } = await import("node:fs");
    const { MIGRATIONS_DIR } = await import("@/lib/db");
    const sql = readFileSync(join(MIGRATIONS_DIR, "ops-0008-attachment-jobs.sql"), "utf8");
    db.exec(sql);
    db.exec(sql);
    const a = saveAttachment(db, "u1", { name: "a.pdf", bytes: PDF }, C);
    db.prepare("INSERT INTO ops_attachment_jobs(attachment_id, job_id) VALUES(?, 'j-1')").run(a.id);
    db.prepare("DELETE FROM ops_attachments WHERE id=?").run(a.id);
    expect(db.prepare("SELECT COUNT(*) AS n FROM ops_attachment_jobs").get()).toEqual({ n: 0 });
  });
});
