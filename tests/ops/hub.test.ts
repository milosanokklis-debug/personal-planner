process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

const ENV = {
  OPS_HUB_URL: "https://hub.test",
  OPS_HUB_ACCESS_CLIENT_ID: "id-123.access",
  OPS_HUB_ACCESS_CLIENT_SECRET: "sekret-value-xyz",
};

let calls: { url: string; init: RequestInit | undefined }[] = [];
function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response> | Response) {
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url;
    calls.push({ url, init });
    return handler(url, init);
  }));
}

beforeEach(() => {
  h.user = { id: "u1", email: "u1@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

describe("hub module", () => {
  it("AC-2.1 calls <OPS_HUB_URL>/v1/... with the Access service-token headers", async () => {
    stubFetch(() => Response.json([]));
    const { withHub } = await import("@/lib/ops/hub");
    const r = await withHub((c) => c.listTasks({ status: "open" }));
    expect(r).toEqual({ ok: true, value: [] });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://hub.test/v1/tasks?status=open");
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get("cf-access-client-id")).toBe("id-123.access");
    expect(headers.get("cf-access-client-secret")).toBe("sekret-value-xyz");
  });

  it.each(["OPS_HUB_URL", "OPS_HUB_ACCESS_CLIENT_ID", "OPS_HUB_ACCESS_CLIENT_SECRET"])(
    "AC-2.2 with %s missing returns not_configured and sends nothing",
    async (k) => {
      delete process.env[k];
      stubFetch(() => Response.json([]));
      const { withHub } = await import("@/lib/ops/hub");
      const r = await withHub((c) => c.listTasks());
      expect(r).toEqual({ ok: false, reason: "not_configured" });
      expect(calls).toHaveLength(0);
    },
  );

  it("AC-2.3 a refused connection returns unavailable and does not throw", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    const { withHub } = await import("@/lib/ops/hub");
    await expect(withHub((c) => c.listTasks())).resolves.toEqual({ ok: false, reason: "unavailable" });
  });

  it("AC-2.3 a hub that never answers times out as unavailable", async () => {
    stubFetch((_u, init) => new Promise<Response>((_res, rej) => {
      init?.signal?.addEventListener("abort", () => rej(init.signal?.reason ?? new Error("aborted")));
    }));
    const { withHub } = await import("@/lib/ops/hub");
    const t0 = Date.now();
    const r = await withHub((c) => c.listTasks(), { timeoutMs: 50 });
    expect(r).toEqual({ ok: false, reason: "unavailable" });
    expect(Date.now() - t0).toBeLessThan(2000);
  });

  it("AC-2.4 a hub error status returns hub_error with status and error, no secret", async () => {
    stubFetch(() => Response.json({ error: "bad_body", detail: "estimate_min must be an integer" }, { status: 422 }));
    const { withHub } = await import("@/lib/ops/hub");
    const r = await withHub((c) => c.patchTask("t1", { estimate_min: 5 }));
    expect(r).toMatchObject({ ok: false, reason: "hub_error", status: 422, error: "bad_body" });
    expect(JSON.stringify(r)).not.toContain("sekret-value-xyz");
    expect(JSON.stringify(r)).not.toContain("id-123.access");
  });
});

describe("GET /api/ops/status", () => {
  it("AC-2.5 reports configured and reachable from /health, with no secret in the reply", async () => {
    stubFetch((url) => (url === "https://hub.test/health" ? new Response("ok", { status: 200 }) : new Response("", { status: 500 })));
    const { GET } = await import("@/app/api/ops/status/route");
    const res = await GET(new Request("https://planner.example.com/api/ops/status"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ configured: true, reachable: true });
    expect(JSON.stringify(body)).not.toContain("sekret-value-xyz");
    expect(calls.map((c) => c.url)).toContain("https://hub.test/health");
  });

  it("AC-2.5 an unreachable hub reports reachable false", async () => {
    stubFetch(() => Promise.reject(new TypeError("fetch failed")));
    const { GET } = await import("@/app/api/ops/status/route");
    const body = await (await GET(new Request("https://planner.example.com/api/ops/status"))).json();
    expect(body).toMatchObject({ configured: true, reachable: false });
  });

  it("AC-2.5 not configured reports configured false and calls nothing", async () => {
    delete process.env.OPS_HUB_URL;
    stubFetch(() => new Response("ok"));
    const { GET } = await import("@/app/api/ops/status/route");
    const body = await (await GET(new Request("https://planner.example.com/api/ops/status"))).json();
    expect(body).toMatchObject({ configured: false, reachable: false });
    expect(calls).toHaveLength(0);
  });

  it("AC-2.5 a signed-out caller gets 401", async () => {
    h.user = null;
    stubFetch(() => new Response("ok"));
    const { GET } = await import("@/app/api/ops/status/route");
    const res = await GET(new Request("https://planner.example.com/api/ops/status"));
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});

describe("hub auth failures (AC-2.6)", () => {
  it("AC-2.6 a redirect is not followed and returns unauthorized", async () => {
    stubFetch((_u, init) => {
      if (init?.redirect !== "manual") return Response.json([]); // a followed redirect would look like success
      return new Response("", { status: 302, headers: { location: "https://evil.example/login" } });
    });
    const { withHub } = await import("@/lib/ops/hub");
    const r = await withHub((c) => c.listTasks());
    expect(r).toEqual({ ok: false, reason: "unauthorized" });
    expect(calls.every((c) => !c.url.startsWith("https://evil.example"))).toBe(true);
  });

  it.each([401, 403])("AC-2.6 a %i from Access returns unauthorized", async (status) => {
    stubFetch(() => new Response("<html>Forbidden</html>", { status }));
    const { withHub } = await import("@/lib/ops/hub");
    await expect(withHub((c) => c.listTasks())).resolves.toEqual({ ok: false, reason: "unauthorized" });
  });

  it("a hub 403 not_hub_repo is a hub error that passes through by name", async () => {
    stubFetch(() => Response.json({ error: "not_hub_repo", detail: "o/x is not in hub_repos" }, { status: 403 }));
    const { withHub, hubFailureResponse } = await import("@/lib/ops/hub");
    const r = await withHub((c) => c.listTasks());
    expect(r).toEqual({ ok: false, reason: "hub_error", status: 403, error: "not_hub_repo", detail: "o/x is not in hub_repos" });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = hubFailureResponse(r as Extract<typeof r, { reason: "hub_error" }>);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_hub_repo" });
  });

  it("any other hub 403 with a JSON error still reads as unauthorized", async () => {
    stubFetch(() => Response.json({ error: "forbidden", detail: "" }, { status: 403 }));
    const { withHub } = await import("@/lib/ops/hub");
    await expect(withHub((c) => c.listTasks())).resolves.toEqual({ ok: false, reason: "unauthorized" });
  });

  it("AC-2.6 /health behind a login redirect is not reachable", async () => {
    stubFetch((_u, init) => (init?.redirect === "manual" ? new Response("", { status: 302 }) : new Response("login page", { status: 200 })));
    const { hubReachable } = await import("@/lib/ops/hub");
    await expect(hubReachable()).resolves.toBe(false);
  });

  it("AC-2.6 an http hub URL other than localhost counts as not configured", async () => {
    process.env.OPS_HUB_URL = "http://hub.test";
    stubFetch(() => Response.json([]));
    const { withHub } = await import("@/lib/ops/hub");
    await expect(withHub((c) => c.listTasks())).resolves.toEqual({ ok: false, reason: "not_configured" });
    expect(calls).toHaveLength(0);
  });
});

describe("owner Access JWT forwarding (X-Owner-Access-Jwt)", () => {
  const ORIGIN = "https://planner.example.com";
  const sentHeaders = () => new Headers(calls[0].init?.headers);

  it("AC-3.1 with ownerFrom carrying cf-access-jwt-assertion, the hub call forwards it next to the service-token headers", async () => {
    stubFetch(() => Response.json([]));
    const { withHub } = await import("@/lib/ops/hub");
    const ownerFrom = new Request(`${ORIGIN}/x`, { headers: { "cf-access-jwt-assertion": "jwt-abc" } });
    expect(await withHub((c) => c.listTasks(), { ownerFrom })).toEqual({ ok: true, value: [] });
    expect(sentHeaders().get("x-owner-access-jwt")).toBe("jwt-abc");
    expect(sentHeaders().get("cf-access-client-id")).toBe("id-123.access");
    expect(sentHeaders().get("cf-access-client-secret")).toBe("sekret-value-xyz");
  });

  it.each([
    ["no ownerFrom", undefined],
    ["a request without the Access header", new Request(`${ORIGIN}/x`)],
  ])("AC-3.2 with %s no x-owner-access-jwt is sent", async (_name, ownerFrom) => {
    stubFetch(() => Response.json([]));
    const { withHub } = await import("@/lib/ops/hub");
    await withHub((c) => c.listTasks(), { ownerFrom });
    expect(sentHeaders().has("x-owner-access-jwt")).toBe(false);
    expect(sentHeaders().get("cf-access-client-id")).toBe("id-123.access");
  });

  const post = (path: string, body: unknown) =>
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { origin: ORIGIN, "content-type": "application/json", "cf-access-jwt-assertion": "owner-jwt" },
      body: JSON.stringify(body),
    });
  const id = { params: Promise.resolve({ id: "x1" }) };
  type Route = { POST: (req: Request, ctx: never) => Promise<Response> };
  it.each<[string, () => Promise<Route>, string, unknown, unknown]>([
    ["answer", () => import("@/app/api/ops/questions/[id]/answer/route"), "/api/ops/questions/x1/answer", { answer: "Option A." }, id],
    ["approve", () => import("@/app/api/ops/jobs/[id]/approve/route"), "/api/ops/jobs/x1/approve", {}, id],
    ["reject", () => import("@/app/api/ops/jobs/[id]/reject/route"), "/api/ops/jobs/x1/reject", { note: "No." }, id],
    ["chat", () => import("@/app/api/ops/jobs/[id]/chat/route"), "/api/ops/jobs/x1/chat", { text: "Go." }, id],
    ["drive", () => import("@/app/api/ops/jobs/[id]/drive/route"), "/api/ops/jobs/x1/drive", { drive: "auto" }, id],
    ["submit", () => import("@/app/api/ops/jobs/[id]/submit/route"), "/api/ops/jobs/x1/submit", {}, id],
    ["console message", () => import("@/app/api/ops/console/[lane]/messages/route"), "/api/ops/console/work/messages", { text: "Hi." }, { params: Promise.resolve({ lane: "work" }) }],
    ["cancel", () => import("@/app/api/ops/console/jobs/[id]/cancel/route"), "/api/ops/console/jobs/x1/cancel", {}, id],
  ])("AC-3.3 the %s route forwards the owner's Access JWT", async (_name, load, path, body, ctx) => {
    stubFetch(() => Response.json({ error: "not_found", detail: "" }, { status: 404 }));
    const { POST } = await load();
    await POST(post(path, body), ctx as never);
    expect(calls).toHaveLength(1);
    expect(sentHeaders().get("x-owner-access-jwt")).toBe("owner-jwt");
  });

  it("AC-3.3 a background read (GET chat) does not forward it", async () => {
    stubFetch(() => Response.json([]));
    const { GET } = await import("@/app/api/ops/jobs/[id]/chat/route");
    await GET(new Request(`${ORIGIN}/api/ops/jobs/x1/chat`, { headers: { "cf-access-jwt-assertion": "owner-jwt" } }), id);
    expect(sentHeaders().has("x-owner-access-jwt")).toBe(false);
  });
});
