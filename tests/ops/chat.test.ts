import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opschat-")), "t.db");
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
const ENV = {
  OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret",
  CONCIERGE_URL: "https://concierge.test", CONCIERGE_ACCESS_CLIENT_ID: "kid", CONCIERGE_ACCESS_CLIENT_SECRET: "ksecret",
  LOCAL_USER_EMAIL: "u1@x.test",
};
let conciergeUp = true;
let conciergeStatus = 200;
let delivered: { headers: Headers; body: Record<string, unknown> }[] = [];
let paths: string[] = [];
let hubCalls: URL[] = [];

const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const ctx = (which: string) => ({ params: Promise.resolve({ which }) });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  for (const t of ["ops_chat_messages", "users"]) if (have.has(t)) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  conciergeUp = true;
  conciergeStatus = 200;
  delivered = [];
  paths = [];
  hubCalls = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.host === "concierge.test") {
      if (!conciergeUp) throw new TypeError("fetch failed");
      const body = JSON.parse(String(init?.body));
      if (conciergeStatus !== 200) return ok({ error: "x" }, conciergeStatus);
      paths.push(url.pathname);
      delivered.push({ headers: new Headers(init?.headers), body });
      return ok({ reply: `re: ${body.text}` });
    }
    if (url.host === "hub.test") {
      hubCalls.push(url);
      const which = url.pathname.match(/^\/v1\/quick\/(today|next|due)$/)?.[1];
      if (which) return ok({ text: `Quick ${which}.`, items: [{ type: "task", id: "t1", title: "Essay", due_at: null }] });
    }
    return ok({ error: "not_found", detail: "" }, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("concierge chat", () => {
  it("AC-8.1 a message to a reachable concierge is stored, sent with its ids and auth, and the reply is stored", async () => {
    const { POST, GET } = await import("@/app/api/ops/chat/route");
    const res = await POST(req("POST", "/api/ops/chat", { id: "m-1", text: "What is due today?" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ message: { id: "m-1", text: "What is due today?", state: "sent", reply: "re: What is due today?" } });
    expect(delivered).toHaveLength(1);
    expect(delivered[0].body).toMatchObject({ message_id: "m-1", text: "What is due today?", source: "web", conversation_id: "owner" });
    expect(delivered[0].headers.get("cf-access-client-id")).toBe("kid");
    expect(delivered[0].headers.get("cf-access-client-secret")).toBe("ksecret");
    const list = (await (await GET(req("GET", "/api/ops/chat"))).json()) as { configured: boolean; messages: Record<string, unknown>[] };
    expect(list.configured).toBe(true);
    expect(list.messages).toEqual([expect.objectContaining({ id: "m-1", state: "sent", reply: "re: What is due today?" })]);
    // the same client id again does not send twice
    expect((await POST(req("POST", "/api/ops/chat", { id: "m-1", text: "What is due today?" }))).status).toBe(200);
    expect(delivered).toHaveLength(1);
  });

  it("AC-8.2 with the concierge unreachable the message is kept as queued and the answer is 202", async () => {
    conciergeUp = false;
    const { POST } = await import("@/app/api/ops/chat/route");
    const res = await POST(req("POST", "/api/ops/chat", { id: "m-2", text: "Mark the first one done" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ message: { id: "m-2", state: "queued", reply: null } });
  });

  it("AC-8.3 queued messages are delivered once each, oldest first, when the concierge returns", async () => {
    conciergeUp = false;
    const { POST } = await import("@/app/api/ops/chat/route");
    await POST(req("POST", "/api/ops/chat", { id: "q-1", text: "first" }));
    await POST(req("POST", "/api/ops/chat", { id: "q-2", text: "second" }));
    const { flushChatOutbox, listMessages } = await import("@/lib/ops/chat");
    await flushChatOutbox(db);
    expect(delivered).toHaveLength(0);
    expect(listMessages(db, U).map((m) => m.state)).toEqual(["queued", "queued"]);
    conciergeUp = true;
    await flushChatOutbox(db);
    await flushChatOutbox(db);
    expect(delivered.map((d) => d.body.text)).toEqual(["first", "second"]);
    expect(listMessages(db, U).map((m) => [m.id, m.state, m.reply])).toEqual([["q-1", "sent", "re: first"], ["q-2", "sent", "re: second"]]);
  });

  it("a message goes to the concierge's real route, /message (no /v1)", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    await POST(req("POST", "/api/ops/chat", { id: "p-1", text: "hi" }));
    expect(paths).toEqual(["/message"]);
  });

  it("AC-8.3 a new message waits behind older queued ones, so order is kept", async () => {
    conciergeUp = false;
    const { POST } = await import("@/app/api/ops/chat/route");
    await POST(req("POST", "/api/ops/chat", { id: "o-1", text: "older" }));
    conciergeUp = true;
    await POST(req("POST", "/api/ops/chat", { id: "o-2", text: "newer" }));
    expect(delivered.map((d) => d.body.text)).toEqual(["older", "newer"]);
  });

  it("AC-8.4 quick answers come from the hub without the concierge; an unknown name is 404", async () => {
    conciergeUp = false;
    const { GET } = await import("@/app/api/ops/quick/[which]/route");
    const res = await GET(req("GET", "/api/ops/quick/today"), ctx("today"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "Quick today.", items: [{ type: "task", id: "t1", title: "Essay", due_at: null }] });
    expect(hubCalls.map((u) => u.pathname)).toEqual(["/v1/quick/today"]);
    expect((await GET(req("GET", "/api/ops/quick/later"), ctx("later"))).status).toBe(404);
    h.user = null;
    expect((await GET(req("GET", "/api/ops/quick/due"), ctx("due"))).status).toBe(401);
  });

  it("AC-8.5 with CONCIERGE_URL unset a message still queues and the page says it is not configured", async () => {
    delete process.env.CONCIERGE_URL;
    const { POST, GET } = await import("@/app/api/ops/chat/route");
    const res = await POST(req("POST", "/api/ops/chat", { id: "c-1", text: "hello" }));
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ message: { state: "queued" } });
    expect((await (await GET(req("GET", "/api/ops/chat"))).json()).configured).toBe(false);
    expect(delivered).toHaveLength(0);
  });

  it("AC-8.1 bad input is 400, a foreign Origin 403, no session 401", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    expect((await POST(req("POST", "/api/ops/chat", { text: "" }))).status).toBe(400);
    expect((await POST(req("POST", "/api/ops/chat", { text: "x".repeat(4001) }))).status).toBe(400);
    expect((await POST(req("POST", "/api/ops/chat", { text: "hi" }, "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await POST(req("POST", "/api/ops/chat", { text: "hi" }))).status).toBe(401);
    expect(delivered).toHaveLength(0);
  });

  it("AC-8.3 busy or rate-limited answers (408, 409, 425, 429) keep the message queued; another 4xx fails it and the queue moves on", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const { flushChatOutbox, listMessages } = await import("@/lib/ops/chat");
    for (const st of [408, 409, 425, 429]) {
      conciergeStatus = st;
      await POST(req("POST", "/api/ops/chat", { id: `r-${st}`, text: `t${st}` }));
    }
    expect(listMessages(db, U).every((m) => m.state === "queued")).toBe(true);
    conciergeStatus = 400;
    await flushChatOutbox(db);
    expect(listMessages(db, U).map((m) => m.state)).toEqual(["failed", "failed", "failed", "failed"]);
  });

  it("AC-8.3 a refused token keeps a message queued, but after 60 tries it fails so later messages can go", async () => {
    const { POST } = await import("@/app/api/ops/chat/route");
    const { flushChatOutbox, listMessages } = await import("@/lib/ops/chat");
    conciergeStatus = 403;
    await POST(req("POST", "/api/ops/chat", { id: "s-1", text: "stuck" }));
    await POST(req("POST", "/api/ops/chat", { id: "s-2", text: "next" }));
    db.prepare("UPDATE ops_chat_messages SET attempts=59 WHERE id='s-1'").run();
    await flushChatOutbox(db);
    expect(listMessages(db, U).map((m) => [m.id, m.state])).toEqual([["s-1", "failed"], ["s-2", "queued"]]);
    conciergeStatus = 200;
    await flushChatOutbox(db);
    expect(delivered.map((d) => d.body.text)).toEqual(["next"]);
  });

  it("AC-8.3 an unreachable concierge never fails a message, however many tries", async () => {
    conciergeUp = false;
    const { POST } = await import("@/app/api/ops/chat/route");
    const { flushChatOutbox, listMessages } = await import("@/lib/ops/chat");
    await POST(req("POST", "/api/ops/chat", { id: "n-1", text: "overnight" }));
    db.prepare("UPDATE ops_chat_messages SET attempts=500 WHERE id='n-1'").run();
    await flushChatOutbox(db);
    expect(listMessages(db, U)[0].state).toBe("queued");
    conciergeUp = true;
    await flushChatOutbox(db);
    expect(listMessages(db, U)[0]).toMatchObject({ state: "sent", reply: "re: overnight" });
  });
});
