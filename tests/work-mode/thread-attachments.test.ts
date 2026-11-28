import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "wmthreadatt-")), "t.db");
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
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const A = { scope: "project", project: "owner/a" } as const;
let delivered: Record<string, unknown>[] = [];

const post = (body: unknown) => new Request(`${ORIGIN}/api/ops/threads`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) });
const get = (qs: string) => new Request(`${ORIGIN}/api/ops/threads?${qs}`);

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  for (const t of ["ops_attachments", "ops_thread_messages", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES('u1','sub-u1','u1@x.test')").run();
  delivered = [];
  vi.stubGlobal("fetch", async (_i: RequestInfo | URL, init?: RequestInit) => {
    delivered.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ reply: "ok" }), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("work mode thread attachments", () => {
  it("a project A attachment goes with a project A message, with the tag line and the note", async () => {
    const { POST, GET } = await import("@/app/api/ops/threads/route");
    const a = saveAttachment(db, "u1", { name: "shot.png", bytes: PNG }, A);
    const res = await POST(post({ id: "m-1", text: "", lane: "work", project: "owner/a", attachments: [a.id] }));
    expect(res.status).toBe(200);
    expect(delivered[0].text).toBe(`[project: owner/a · lane: work]\n[Attachments: shot.png (${PNG.length} B)]`);
    const meta = [{ id: a.id, name: "shot.png", size: PNG.length, mime: "image/png" }];
    expect((await (await GET(get("lane=work&project=owner/a"))).json()).messages[0].attachments).toEqual(meta);
  });

  it("an attachment uploaded for project A cannot be linked to a message in project B or the personal thread", async () => {
    const { POST, GET } = await import("@/app/api/ops/threads/route");
    const a = saveAttachment(db, "u1", { name: "shot.png", bytes: PNG }, A);
    const toB = await POST(post({ id: "m-b", text: "hi", lane: "work", project: "owner/b", attachments: [a.id] }));
    expect(toB.status).toBe(403);
    expect((await toB.json()).error).toBe("That attachment belongs to another thread.");
    expect((await POST(post({ id: "m-p", text: "hi", lane: "personal", attachments: [a.id] }))).status).toBe(403);
    expect(delivered).toHaveLength(0);
    expect(db.prepare("SELECT message_id FROM ops_attachments WHERE id=?").get(a.id)).toEqual({ message_id: null });
    // and a project B message with the same id never lists project A's files
    expect((await POST(post({ id: "m-1", text: "a", lane: "work", project: "owner/a", attachments: [a.id] }))).status).toBe(200);
    db.prepare("INSERT INTO ops_thread_messages(id,user_id,lane,project,conversation_id,text) VALUES('m-1x','u1','work','owner/b','work:owner/b','b')").run();
    const listB = (await (await GET(get("lane=work&project=owner/b"))).json()).messages as { attachments?: unknown }[];
    expect(listB.every((m) => !m.attachments)).toBe(true);
  });

  it("a personal attachment works in the personal thread", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    const p = saveAttachment(db, "u1", { name: "list.png", bytes: PNG }, { scope: "personal", project: null });
    expect((await POST(post({ id: "m-1", text: "groceries", lane: "personal", attachments: [p.id] }))).status).toBe(200);
    expect(String(delivered[0].text)).toMatch(/\ngroceries\n\[Attachments: list\.png \(9 B\)\]$/);
  });

  it("reusing a project B message id from project A with A's files is refused and leaves them unlinked", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    expect((await POST(post({ id: "m-b", text: "b", lane: "work", project: "owner/b" }))).status).toBe(200);
    const a = saveAttachment(db, "u1", { name: "shot.png", bytes: PNG }, A);
    expect((await POST(post({ id: "m-b", text: "a", lane: "work", project: "owner/a", attachments: [a.id] }))).status).toBe(409);
    expect(db.prepare("SELECT message_id FROM ops_attachments WHERE id=?").get(a.id)).toEqual({ message_id: null });
  });
});
