import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_URL = "https://planner.example.com";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ORIGIN = "https://planner.example.com";
const HUB = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const link = (payload: Record<string, unknown>) => `https://hub.test/p/a/${Buffer.from(JSON.stringify(payload)).toString("base64url")}.c2lnbmF0dXJl`;
const note = (id: string, kind: string, created_at: string, extra: Record<string, unknown> = {}) => ({
  id, kind, dedupe_key: `${kind}:${id}`, title: `Title ${id}`, body: `Body ${id}`, actions: [], items: [], state: "sent",
  hold_until: null, created_at, sent_at: created_at, last_error: null, ...extra,
});
let notifications: Record<string, unknown>[] = [];
let calls: { method: string; url: URL; body: Record<string, unknown> | undefined }[] = [];
let progressStatus = 200;
let hubPages = false;

const req = (method: string, path: string, body?: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}${path}`, { method, headers: { origin, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, HUB);
  notifications = [];
  calls = [];
  progressStatus = 200;
  hubPages = false;
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url);
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url.pathname === "/v1/notifications") {
      if (!hubPages) return ok(notifications);
      const since = url.searchParams.get("since") ?? "";
      return ok(notifications.filter((n) => String(n.created_at) > since).slice(0, 200)); // oldest first, 200 max, like the hub
    }
    const m = url.pathname.match(/^\/v1\/tasks\/([^/]+)\/progress$/);
    if (m && method === "POST")
      return progressStatus === 409 ? ok({ error: "task_closed", detail: "" }, 409) : ok({ id: m[1], status: body.answer === "done" ? "done" : "in_progress" });
    return ok({ error: "not_found", detail: "" }, 404);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(HUB)) delete process.env[k];
});

describe("inbox", () => {
  it("AC-7.1 lists the hub's notifications newest first, with items and action labels but no one-tap link urls", async () => {
    notifications = [
      note("n1", "summary", "2026-11-23T12:30:00.000Z"),
      note("n2", "progress", "2026-11-23T15:00:00.000Z", {
        items: [{ task_id: "t1", title: "Essay", actions: [{ label: "Done", url: link({ n: "n2", a: "done", t: "t1", e: 1 }) }] }],
      }),
      note("n3", "warning", "2026-11-23T14:00:00.000Z"),
    ];
    const { GET } = await import("@/app/api/ops/inbox/route");
    const res = await GET(req("GET", "/api/ops/inbox"));
    expect(res.status).toBe(200);
    const b = (await res.json()) as { notifications: Record<string, unknown>[] };
    expect(b.notifications.map((n) => n.id)).toEqual(["n2", "n3", "n1"]);
    expect(b.notifications[0]).toMatchObject({ kind: "progress", title: "Title n2", body: "Body n2", items: [{ task_id: "t1", title: "Essay" }] });
    expect(JSON.stringify(b)).not.toContain("/p/a/");
    const since = calls.find((c) => c.url.pathname === "/v1/notifications")!.url.searchParams.get("since");
    expect(since && !Number.isNaN(Date.parse(since))).toBe(true);
    h.user = null;
    expect((await GET(req("GET", "/api/ops/inbox"))).status).toBe(401);
  });

  it("AC-7.2 Done, Partly with minutes left and Not started go to POST /v1/tasks/:id/progress", async () => {
    const { POST } = await import("@/app/api/ops/inbox/progress/route");
    expect((await POST(req("POST", "/api/ops/inbox/progress", { task_id: "t1", answer: "done" }))).status).toBe(200);
    expect((await POST(req("POST", "/api/ops/inbox/progress", { task_id: "t1", answer: "partly", minutes_left: 45 }))).status).toBe(200);
    expect((await POST(req("POST", "/api/ops/inbox/progress", { task_id: "t2", answer: "not_started" }))).status).toBe(200);
    const sent = calls.filter((c) => c.url.pathname.endsWith("/progress")).map((c) => [c.url.pathname, c.body]);
    expect(sent).toEqual([
      ["/v1/tasks/t1/progress", { answer: "done" }],
      ["/v1/tasks/t1/progress", { answer: "partly", minutes_left: 45 }],
      ["/v1/tasks/t2/progress", { answer: "not_started" }],
    ]);
  });

  it("AC-7.2 bad answers are 400 with no hub call; a closed task is 409 task_closed; a foreign Origin is 403", async () => {
    const { POST } = await import("@/app/api/ops/inbox/progress/route");
    for (const b of [{ task_id: "t1", answer: "maybe" }, { task_id: "t1", answer: "done", minutes_left: 5 }, { task_id: "t1", answer: "partly", minutes_left: -1 }, { task_id: "t1", answer: "partly", minutes_left: 10001 }, { answer: "done" }])
      expect((await POST(req("POST", "/api/ops/inbox/progress", b))).status).toBe(400);
    expect(calls).toHaveLength(0);
    progressStatus = 409;
    const res = await POST(req("POST", "/api/ops/inbox/progress", { task_id: "t1", answer: "partly" }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "task_closed" });
    expect((await POST(req("POST", "/api/ops/inbox/progress", { task_id: "t1", answer: "done" }, "https://evil.test"))).status).toBe(403);
  });

  it("AC-7.3 a proposal notification carries the proposal id, so Approve/Reject go through the approvals route", async () => {
    notifications = [note("n4", "proposal", "2026-11-23T15:00:00.000Z", {
      actions: [{ label: "Approve", url: link({ n: "n4", a: "approve", p: "prop-7", e: 1 }) }, { label: "Reject", url: link({ n: "n4", a: "reject", p: "prop-7", e: 1 }) }],
    })];
    const { GET } = await import("@/app/api/ops/inbox/route");
    const b = (await (await GET(req("GET", "/api/ops/inbox"))).json()) as { notifications: Record<string, unknown>[] };
    expect(b.notifications[0]).toMatchObject({ kind: "proposal", proposal_id: "prop-7", actions: ["Approve", "Reject"] });
    const { inboxActionPath } = await import("@/lib/ops/inbox");
    expect(inboxActionPath("prop-7")).toBe("/api/ops/proposals/prop-7/decide");
  });

  it("AC-7.1 with more than 200 notifications in the week the newest still show (the hub pages oldest first)", async () => {
    hubPages = true;
    const base = Date.now() - 3 * 86_400_000;
    notifications = Array.from({ length: 450 }, (_, i) => note(`k${i}`, "summary", new Date(base + i * 60_000).toISOString()));
    const { GET } = await import("@/app/api/ops/inbox/route");
    const b = (await (await GET(req("GET", "/api/ops/inbox"))).json()) as { notifications: { id: string }[] };
    expect(b.notifications[0].id).toBe("k449");
    expect(b.notifications).toHaveLength(450);
  });

  it("AC-14.3 notes sharing the last timestamp of a full page are all shown once, newest first", async () => {
    hubPages = true;
    const base = Date.now() - 2 * 86_400_000;
    const at = (m: number) => new Date(base + m * 60_000).toISOString();
    // 199 distinct times, then 5 notes at one time: the first page ends inside that group
    notifications = [
      ...Array.from({ length: 199 }, (_, i) => note(`a${i}`, "summary", at(i))),
      ...Array.from({ length: 5 }, (_, i) => note(`same${i}`, "warning", at(300))),
      note("last", "summary", at(400)),
    ];
    const { GET } = await import("@/app/api/ops/inbox/route");
    const b = (await (await GET(req("GET", "/api/ops/inbox"))).json()) as { notifications: { id: string }[] };
    const ids = b.notifications.map((n) => n.id);
    expect(ids[0]).toBe("last");
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(205);
    for (let i = 0; i < 5; i++) expect(ids).toContain(`same${i}`);
  });
});
