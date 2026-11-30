import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "wmthreads-")), "t.db");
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
let conciergeUp = true;
let conciergeStatus = 200;
let delivered: Record<string, unknown>[] = [];
let workUp = true;
let workTries: string[] = [];
let workDelivered: { body: Record<string, unknown>; headers: Record<string, string> }[] = [];
const WORK_KEYS = ["WORK_CONCIERGE_URL", "WORK_CONCIERGE_ACCESS_CLIENT_ID", "WORK_CONCIERGE_ACCESS_CLIENT_SECRET"];

const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const work = (id: string, text: string, project = "owner/repo") => ({ id, text, lane: "work", project });

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.user = { id: U, email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  for (const t of ["ops_thread_messages", "ops_chat_messages", "users"]) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run("u2", "sub-u2", "u2@x.test");
  conciergeUp = true;
  conciergeStatus = 200;
  delivered = [];
  workDelivered = [];
  workUp = true;
  workTries = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.host === "work-concierge.test" && url.pathname === "/message") {
      const body = JSON.parse(String(init?.body));
      workTries.push(body.message_id);
      if (!workUp) throw new TypeError("fetch failed");
      workDelivered.push({ body, headers: init?.headers as Record<string, string> });
      return ok({ reply: `work re: ${body.conversation_id}` });
    }
    if (url.host === "concierge.test" && url.pathname === "/message") {
      if (!conciergeUp) throw new TypeError("fetch failed");
      if (conciergeStatus !== 200) return ok({ error: "x" }, conciergeStatus);
      const body = JSON.parse(String(init?.body));
      delivered.push(body);
      return ok({ reply: `re: ${body.conversation_id}` });
    }
    return ok({ error: "not_found" }, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of [...Object.keys(ENV), ...WORK_KEYS]) delete process.env[k];
});

describe("work mode threads", () => {
  it("a project message goes to conversation work:owner/repo with the tag line first", async () => {
    const { POST, GET } = await import("@/app/api/ops/threads/route");
    const res = await POST(req("POST", "/api/ops/threads", work("m-1", "Ship the fix")));
    expect(res.status).toBe(200);
    const { conciergeConversationId } = await import("@/lib/ops/concierge");
    const cid = conciergeConversationId("work:owner/repo");
    // the concierge accepts only /^[A-Za-z0-9_-]{1,64}$/: the stored id stays work:owner/repo, the sent one is mapped
    expect(cid).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(await res.json()).toMatchObject({ message: { id: "m-1", lane: "work", project: "owner/repo", text: "Ship the fix", state: "sent", reply: `re: ${cid}` } });
    expect(delivered).toEqual([{ conversation_id: cid, message_id: "m-1", text: "[project: owner/repo · lane: work]\nShip the fix", source: "web", lane: "work" }]);
    const list = await (await GET(req("GET", "/api/ops/threads?lane=work&project=owner/repo"))).json();
    expect(list.messages.map((m: { id: string }) => m.id)).toEqual(["m-1"]);
    // another project's thread is separate
    expect((await (await GET(req("GET", "/api/ops/threads?lane=work&project=owner/other"))).json()).messages).toEqual([]);
  });

  it("with WORK_CONCIERGE_URL set, a work thread goes to the work concierge with its own token; personal stays on the default", async () => {
    Object.assign(process.env, { WORK_CONCIERGE_URL: "https://work-concierge.test", WORK_CONCIERGE_ACCESS_CLIENT_ID: "wid", WORK_CONCIERGE_ACCESS_CLIENT_SECRET: "wsecret" });
    const { POST, GET } = await import("@/app/api/ops/threads/route");
    expect((await POST(req("POST", "/api/ops/threads", work("wk-1", "Ship")))).status).toBe(200);
    expect((await POST(req("POST", "/api/ops/threads", { id: "pk-1", text: "Rent", lane: "personal" }))).status).toBe(200);
    expect(workDelivered.map((d) => d.body.message_id)).toEqual(["wk-1"]);
    expect(workDelivered[0].headers).toMatchObject({ "CF-Access-Client-Id": "wid", "CF-Access-Client-Secret": "wsecret" });
    expect(delivered.map((d) => d.message_id)).toEqual(["pk-1"]);
    // configured follows the lane: only the work URL set means work is configured and personal is not
    delete process.env.CONCIERGE_URL;
    expect((await (await GET(req("GET", "/api/ops/threads?lane=work&project=owner/repo"))).json()).configured).toBe(true);
    expect((await (await GET(req("GET", "/api/ops/threads?lane=personal"))).json()).configured).toBe(false);
  });

  it("a personal message goes to conversation personal with the lane tag and no project", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    const res = await POST(req("POST", "/api/ops/threads", { id: "p-1", text: "Remind me about rent", lane: "personal" }));
    expect(res.status).toBe(200);
    expect(delivered[0]).toMatchObject({ conversation_id: "personal", text: "[lane: personal]\nRemind me about rent", lane: "personal" });
  });

  it("is queued (202) while the concierge is unreachable, then delivered in order on flush", async () => {
    conciergeUp = false;
    const { POST } = await import("@/app/api/ops/threads/route");
    expect((await POST(req("POST", "/api/ops/threads", work("q-1", "first")))).status).toBe(202);
    expect((await POST(req("POST", "/api/ops/threads", { id: "q-2", text: "second", lane: "personal" }))).status).toBe(202);
    const { flushThreads, listThread } = await import("@/lib/ops/threads");
    conciergeUp = true;
    await flushThreads(db);
    expect(delivered.map((d) => d.message_id)).toEqual(["q-1", "q-2"]);
    expect(listThread(db, U, "work:owner/repo")[0]).toMatchObject({ state: "sent" });
  });

  it("a down work concierge does not block personal delivery; order within the work lane is kept", async () => {
    Object.assign(process.env, { WORK_CONCIERGE_URL: "https://work-concierge.test" });
    workUp = false;
    const { POST } = await import("@/app/api/ops/threads/route");
    const { flushThreads, listThread } = await import("@/lib/ops/threads");
    expect((await POST(req("POST", "/api/ops/threads", work("wd-1", "first work")))).status).toBe(202);
    expect((await POST(req("POST", "/api/ops/threads", work("wd-2", "second work")))).status).toBe(202);
    expect((await POST(req("POST", "/api/ops/threads", { id: "pd-1", text: "personal", lane: "personal" }))).status).toBe(200);
    expect(delivered.map((d) => d.message_id)).toEqual(["pd-1"]);
    // each run tries only the oldest work message, then skips the rest of that lane
    expect(workTries.filter((t) => t === "wd-2")).toEqual([]);
    expect(listThread(db, U, "work:owner/repo").map((m) => m.state)).toEqual(["queued", "queued"]);
    workUp = true;
    await flushThreads(db);
    expect(workDelivered.map((d) => d.body.message_id)).toEqual(["wd-1", "wd-2"]);
  });

  it("the same id is idempotent; another user's id is 409", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    await POST(req("POST", "/api/ops/threads", work("i-1", "once")));
    expect((await POST(req("POST", "/api/ops/threads", work("i-1", "once")))).status).toBe(200);
    expect(delivered).toHaveLength(1);
    h.user = { id: "u2", email: "u2@x.test", name: null, picture: null };
    expect((await POST(req("POST", "/api/ops/threads", work("i-1", "mine")))).status).toBe(409);
  });

  it("bad input is 400 (bad project, personal with a project, no lane), foreign origin 403, no user 401", async () => {
    const { POST, GET } = await import("@/app/api/ops/threads/route");
    for (const b of [work("b-1", "x", "not a repo"), work("b-2", "x", "a/b/c"), { text: "x", lane: "work" }, { text: "x", lane: "personal", project: "o/r" }, { text: "x" }, work("b-3", "")]) {
      expect((await POST(req("POST", "/api/ops/threads", b))).status).toBe(400);
    }
    expect((await GET(req("GET", "/api/ops/threads?lane=work&project=../x"))).status).toBe(400);
    expect((await POST(req("POST", "/api/ops/threads", work("b-4", "x"), "https://evil.test"))).status).toBe(403);
    h.user = null;
    expect((await POST(req("POST", "/api/ops/threads", work("b-5", "x")))).status).toBe(401);
    expect(delivered).toHaveLength(0);
  });

  it("a bad request fails at once; a refused token fails after 60 tries", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    const { flushThreads, listThread } = await import("@/lib/ops/threads");
    conciergeStatus = 400;
    await POST(req("POST", "/api/ops/threads", work("f-1", "bad")));
    expect(listThread(db, U, "work:owner/repo")[0].state).toBe("failed");
    conciergeStatus = 403;
    await POST(req("POST", "/api/ops/threads", work("f-2", "stuck")));
    expect(listThread(db, U, "work:owner/repo")[1].state).toBe("queued");
    db.prepare("UPDATE ops_thread_messages SET attempts=59 WHERE id='f-2'").run();
    await flushThreads(db);
    expect(listThread(db, U, "work:owner/repo")[1].state).toBe("failed");
  });

  it("never touches the concierge chat outbox", async () => {
    const { POST } = await import("@/app/api/ops/threads/route");
    conciergeUp = false;
    await POST(req("POST", "/api/ops/threads", work("c-1", "x")));
    expect(db.prepare("SELECT COUNT(*) AS n FROM ops_chat_messages").get()).toEqual({ n: 0 });
  });
});

describe("engine mapping", () => {
  it("maps each lane to its conversation and tag", async () => {
    const { engineFor } = await import("@/lib/ops/engine");
    expect(engineFor("work").conversationIdFor("o/r")).toBe("work:o/r");
    expect(engineFor("work").tag("o/r")).toBe("[project: o/r · lane: work]");
    expect(engineFor("personal").conversationIdFor()).toBe("personal");
    expect(engineFor("personal").tag()).toBe("[lane: personal]");
  });
});
