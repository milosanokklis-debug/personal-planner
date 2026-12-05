import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";
process.env.DATABASE_PATH = join(mkdtempSync(join(tmpdir(), "opstrig-")), "t.db");
process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");

const h = vi.hoisted(() => ({ replans: [] as { taskId: string; reason: string }[], next: [] as ("busy" | "throw" | "hub" | "error")[] }));
vi.mock("@/lib/ops/replan", () => ({
  runReplan: vi.fn(async (_db: unknown, _u: unknown, o: { taskId: string; reason: string }) => {
    const n = h.next.shift();
    if (n === "busy") return { status: "busy" };
    if (n === "throw") throw new Error("boom");
    if (n === "hub") return { status: "hub", failure: { ok: false, reason: "unavailable" } };
    if (n === "error") return { status: "error", error: "google 429" };
    h.replans.push({ taskId: o.taskId, reason: o.reason });
    return { status: "ok", taskId: o.taskId, deleted: 0, created: 0, moved: 0, shortened: 0, unplaced: [], synced: true };
  }),
}));

type Db = ReturnType<typeof import("@/lib/db").getDb>;
let db: Db;
const U = "u1";
const SECRET = "test-replan-secret";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
let hubEvents: { id: number; at: string; actor: string; type: string; subject_id: string; data: Record<string, unknown> }[] = [];
let eventQueries: URLSearchParams[] = [];

const ev = (id: number, type: string, task_id: string, reason = "partly") => ({ id, at: "2026-11-23T14:00:00.000Z", actor: "hub", type, subject_id: task_id, data: { task_id, reason } });
const sign = (body: string, secret = SECRET) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
const post = (body: string, sig?: string) =>
  new Request("http://localhost:3000/api/ops/replan", { method: "POST", headers: { "content-type": "application/json", ...(sig ? { "x-ops-hub-signature-256": sig } : {}) }, body });
const settle = () => new Promise((r) => setTimeout(r, 20));

beforeAll(async () => {
  const mod = await import("@/lib/db");
  db = mod.getDb();
  mod.migrate(db);
});
afterAll(() => db?.close());
beforeEach(() => {
  h.replans = [];
  h.next = [];
  Object.assign(process.env, HUB, { LOCAL_USER_EMAIL: "u1@x.test", REPLAN_SECRET: SECRET });
  const have = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((r) => r.name));
  for (const t of ["ops_state", "ops_replan_seen", "users"]) if (have.has(t)) db.prepare(`DELETE FROM ${t}`).run();
  db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(U, "sub-u1", "u1@x.test");
  hubEvents = [];
  eventQueries = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.host === "hub.test" && url.pathname === "/v1/events") {
      eventQueries.push(url.searchParams);
      const since = Number(url.searchParams.get("since") ?? 0);
      return ok(hubEvents.filter((e) => e.id > since)); // ignores `type`, like a v1 hub
    }
    if (url.host === "hub.test" && url.pathname === "/v1/tasks") return ok([]);
    return new Response(JSON.stringify({ error: "not_found", detail: "" }), { status: 404 });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of [...Object.keys(HUB), "LOCAL_USER_EMAIL", "REPLAN_SECRET"]) delete process.env[k];
});

describe("replan route", () => {
  it("AC-5.1 without REPLAN_SECRET every call is 401 and nothing is replanned", async () => {
    delete process.env.REPLAN_SECRET;
    const { POST } = await import("@/app/api/ops/replan/route");
    const body = JSON.stringify({ task_id: "t1", reason: "partly", event_id: 5 });
    expect((await POST(post(body, sign(body)))).status).toBe(401);
    process.env.REPLAN_SECRET = "";
    expect((await POST(post(body, sign(body, "")))).status).toBe(401);
    await settle();
    expect(h.replans).toEqual([]);
  });

  it("AC-5.2 a missing or bad signature is 401; a valid one is 202 and replans the task once", async () => {
    const { POST } = await import("@/app/api/ops/replan/route");
    const body = JSON.stringify({ task_id: "t1", reason: "partly", event_id: 5 });
    expect((await POST(post(body))).status).toBe(401);
    expect((await POST(post(body, sign(body, "other-secret")))).status).toBe(401);
    expect((await POST(post(body, "sha256=zz"))).status).toBe(401);
    expect((await POST(post(`${body} `, sign(body)))).status).toBe(401); // signature is over the raw body
    expect((await POST(post(body, sign(body)))).status).toBe(202);
    await settle();
    expect(h.replans).toEqual([{ taskId: "t1", reason: "partly" }]);
    // the same event again is accepted but not replanned twice
    expect((await POST(post(body, sign(body)))).status).toBe(202);
    await settle();
    expect(h.replans).toHaveLength(1);
  });

  it("AC-5.2 a signed body without a task id is 422", async () => {
    const { POST } = await import("@/app/api/ops/replan/route");
    const body = JSON.stringify({ reason: "partly", event_id: 6 });
    expect((await POST(post(body, sign(body)))).status).toBe(422);
  });
});

describe("replan poller", () => {
  it("AC-5.3 the first run stores the newest event id and replans nothing; later runs replan each new request once", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    hubEvents = [ev(1, "replan.requested", "old1"), ev(2, "replan.requested", "old2")];
    await pollReplanRequests(db);
    expect(h.replans).toEqual([]);
    hubEvents.push(ev(3, "replan.requested", "t3", "new_due_soon"), ev(4, "replan.requested", "t4", "rollover"));
    await pollReplanRequests(db);
    expect(h.replans).toEqual([{ taskId: "t3", reason: "new_due_soon" }, { taskId: "t4", reason: "rollover" }]);
    expect(eventQueries.at(-1)?.get("since")).toBe("2");
    expect(eventQueries.at(-1)?.get("type")).toBe("replan.requested");
    await pollReplanRequests(db);
    expect(h.replans).toHaveLength(2);
    expect(eventQueries.at(-1)?.get("since")).toBe("4");
  });

  it("the cursor is the highest event id seen: the second poll asks since=3", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    hubEvents = [ev(1, "replan.requested", "a"), ev(2, "replan.requested", "b"), ev(3, "replan.requested", "c")];
    await pollReplanRequests(db);
    await pollReplanRequests(db);
    expect(eventQueries.map((q) => q.get("since"))).toEqual(["0", "3"]);
    const stored = db.prepare("SELECT value FROM ops_state WHERE user_id=? AND key='replan_events_cursor'").get(U) as { value: string };
    expect(stored.value).toBe("3");
  });

  it("with no replan events each poll is one /events call and the stored cursor never goes backwards", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    const cursor = () => (db.prepare("SELECT value FROM ops_state WHERE user_id=? AND key='replan_events_cursor'").get(U) as { value: string } | undefined)?.value;
    db.prepare("INSERT INTO ops_state(user_id,key,value,updated_at) VALUES(?,?,?,?)").run(U, "replan_events_cursor", "41", new Date().toISOString());
    for (let i = 1; i <= 3; i++) {
      await pollReplanRequests(db);
      expect(eventQueries).toHaveLength(i);
      expect(eventQueries[i - 1].get("since")).toBe("41");
      expect(cursor()).toBe("41");
    }
  });

  it("AC-5.4 only replan.requested events trigger a replan, even when the hub ignores the type filter", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    await pollReplanRequests(db); // no events yet: cursor 0
    hubEvents = [ev(1, "task.progress", "x1"), ev(2, "replan.requested", "t2"), ev(3, "job.created", "x3")];
    await pollReplanRequests(db);
    expect(h.replans).toEqual([{ taskId: "t2", reason: "partly" }]);
  });

  it("AC-5.5 an event already handled by the route is not replanned again by the poller", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    const { POST } = await import("@/app/api/ops/replan/route");
    await pollReplanRequests(db);
    const body = JSON.stringify({ task_id: "t7", reason: "partly", event_id: 7 });
    expect((await POST(post(body, sign(body)))).status).toBe(202);
    await settle();
    hubEvents = [ev(7, "replan.requested", "t7")];
    await pollReplanRequests(db);
    expect(h.replans).toEqual([{ taskId: "t7", reason: "partly" }]);
  });

  it("AC-5.2 a body over 16 KB is refused before the signature is checked", async () => {
    const { POST } = await import("@/app/api/ops/replan/route");
    const big = JSON.stringify({ task_id: "t1", reason: "partly", event_id: 9, pad: "x".repeat(20_000) });
    expect((await POST(post(big, sign(big)))).status).toBe(413);
    const wide = JSON.stringify({ task_id: "t1", reason: "partly", event_id: 9, pad: "é".repeat(9_000) }); // 18 KB in bytes
    expect((await POST(post(wide, sign(wide)))).status).toBe(413);
    await settle();
    expect(h.replans).toEqual([]);
  });

  it("AC-5.5 a replan the route could not run (plan busy, or an error) is retried by the poller", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    const { POST } = await import("@/app/api/ops/replan/route");
    hubEvents = [ev(1, "x", "x")];
    await pollReplanRequests(db); // cursor 1
    hubEvents.push(ev(8, "replan.requested", "t8"), ev(9, "replan.requested", "t9"));
    await pollReplanRequests(db); // both replanned, cursor 9
    expect(h.replans).toHaveLength(2);
    h.next = ["busy"];
    const body = JSON.stringify({ task_id: "t10", reason: "partly", event_id: 10 });
    expect((await POST(post(body, sign(body)))).status).toBe(202);
    await settle();
    hubEvents.push(ev(10, "replan.requested", "t10"));
    await pollReplanRequests(db);
    expect(h.replans.map((r) => r.taskId)).toEqual(["t8", "t9", "t10"]);
    await pollReplanRequests(db);
    expect(h.replans).toHaveLength(3);
  });

  it("AC-5.3 a replan that throws in the poller is tried again next poll, once", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    await pollReplanRequests(db);
    hubEvents = [ev(1, "replan.requested", "t1")];
    h.next = ["throw"];
    await pollReplanRequests(db).catch(() => undefined);
    expect(h.replans).toEqual([]);
    await pollReplanRequests(db);
    expect(h.replans).toEqual([{ taskId: "t1", reason: "partly" }]);
    await pollReplanRequests(db);
    expect(h.replans).toHaveLength(1);
  });

  it("AC-5.3 a hub that ignores since does not make the poller loop for ever", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    await pollReplanRequests(db);
    const page = Array.from({ length: 1000 }, (_, i) => ev(i + 1, "task.progress", "x"));
    hubEvents = page;
    await pollReplanRequests(db);
    let n = 0;
    // the same full page whatever since says; after 50 calls an empty page, so a looping poller still ends
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(++n > 50 ? [] : page), { status: 200, headers: { "content-type": "application/json" } }));
    await pollReplanRequests(db);
    expect(n).toBeLessThanOrEqual(5);
  });

  it("AC-5.3 a replan that failed on the hub or Google stays pending and is retried; after a day it is given up", async () => {
    const { pollReplanRequests } = await import("@/lib/ops/replan-trigger");
    await pollReplanRequests(db);
    hubEvents = [ev(1, "replan.requested", "t1")];
    h.next = ["hub"];
    await pollReplanRequests(db);
    expect(h.replans).toEqual([]);
    h.next = ["error"];
    await pollReplanRequests(db);
    expect(h.replans).toEqual([]);
    await pollReplanRequests(db);
    expect(h.replans).toEqual([{ taskId: "t1", reason: "partly" }]);
    hubEvents.push(ev(2, "replan.requested", "t2"));
    h.next = ["error"];
    await pollReplanRequests(db);
    db.prepare("UPDATE ops_replan_seen SET at=? WHERE event_id=2").run(new Date(Date.now() - 25 * 3600_000).toISOString());
    h.next = ["error"];
    await pollReplanRequests(db);
    expect((db.prepare("SELECT state FROM ops_replan_seen WHERE event_id=2").get() as { state: string }).state).toBe("done");
    await pollReplanRequests(db);
    expect(h.replans.map((r) => r.taskId)).toEqual(["t1"]);
  });
});
