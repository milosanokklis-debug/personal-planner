import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opsclear-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const ORIGIN = "https://planner.example.com";
const ENV = { CONCIERGE_URL: "https://concierge.test", CONCIERGE_ACCESS_CLIENT_ID: "kid", CONCIERGE_ACCESS_CLIENT_SECRET: "ksecret", LOCAL_USER_EMAIL: "u1@x.test" };
let up = true;
let delivered: Record<string, unknown>[] = [];
let otherHosts = 0;
const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  for (const t of ["ops_chat_messages", "ops_state", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  up = true;
  delivered = [];
  otherHosts = 0;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    if (url.host !== "concierge.test") { otherHosts++; return Response.json({}, { status: 404 }); }
    if (!up) throw new TypeError("fetch failed");
    const body = JSON.parse(String(init?.body));
    delivered.push(body);
    return Response.json({ reply: `re: ${body.text}` });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("concierge Clear chat", () => {
  it("the current conversation defaults to owner, changes on clear, matches the id rule and is stable", async () => {
    const { currentConversation, clearConversation } = await import("@/lib/ops/chat");
    expect(currentConversation(db, U)).toBe("owner");
    const id = clearConversation(db, U);
    expect(id).not.toBe("owner");
    expect(id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(currentConversation(db, U)).toBe(id);
    expect(currentConversation(db, U)).toBe(id);
  });

  it("a message after a clear reaches the concierge with the new conversation id", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const clear = await import("@/app/api/ops/chat/clear/route");
    await POST(req("POST", "/api/ops/chat", { id: "a-1", text: "one" }));
    const res = await clear.POST(req("POST", "/api/ops/chat/clear"));
    const b = (await res.json()) as { conversation_id: string; messages: unknown[] };
    expect(b.messages).toEqual([]);
    await POST(req("POST", "/api/ops/chat", { id: "a-2", text: "two" }));
    expect(delivered.map((d) => d.conversation_id)).toEqual(["owner", b.conversation_id]);
    expect(otherHosts).toBe(0);
  });

  it("archives: GET is empty after a clear and the old rows stay in the table", async () => {
    const { POST, GET } = await import("@/app/api/ops/chat/route");
    const clear = await import("@/app/api/ops/chat/clear/route");
    await POST(req("POST", "/api/ops/chat", { id: "b-1", text: "one" }));
    await clear.POST(req("POST", "/api/ops/chat/clear"));
    expect(((await (await GET(req("GET", "/api/ops/chat"))).json()) as { messages: unknown[] }).messages).toEqual([]);
    expect(db.prepare("SELECT conversation_id FROM ops_chat_messages WHERE id='b-1'").get()).toEqual({ conversation_id: "owner" });
  });

  it("a message queued before the clear is still delivered later under its old id", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const clear = await import("@/app/api/ops/chat/clear/route");
    const { flushChatOutbox } = await import("@/lib/ops/chat");
    up = false;
    await POST(req("POST", "/api/ops/chat", { id: "c-1", text: "old" }));
    const { conversation_id } = (await (await clear.POST(req("POST", "/api/ops/chat/clear"))).json()) as { conversation_id: string };
    await POST(req("POST", "/api/ops/chat", { id: "c-2", text: "new" }));
    up = true;
    await flushChatOutbox(db);
    expect(delivered.map((d) => [d.text, d.conversation_id])).toEqual([["old", "owner"], ["new", conversation_id]]);
  });

  it("refuses a wrong origin (403) and no user (401), and changes nothing", async () => {
    const clear = await import("@/app/api/ops/chat/clear/route");
    expect((await clear.POST(req("POST", "/api/ops/chat/clear", undefined, "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await clear.POST(req("POST", "/api/ops/chat/clear"))).status).toBe(401);
    const { currentConversation } = await import("@/lib/ops/chat");
    expect(currentConversation(db, U)).toBe("owner");
  });
});
