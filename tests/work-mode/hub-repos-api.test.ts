process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { getDb, migrate } from "@/lib/db";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret", LOCAL_USER_EMAIL: "owner@x.test" };
const user = (id: string) => ({ id, email: `${id}@x.test`, name: null, picture: null });

type Call = { method: string; path: string; body: unknown; headers: Headers };
let calls: Call[] = [];
let repos: string[] = [];
let patchStatus = 200;

beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});

beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = user("owner");
  calls = [];
  repos = ["a/b"];
  patchStatus = 200;
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof u === "string" ? u : u instanceof URL ? u.toString() : u.url);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path: url.pathname, body, headers: new Headers(init?.headers) });
    if (url.pathname !== "/v1/settings/hub-repos") return Response.json({ error: "not_found", detail: "" }, { status: 404 });
    if (init?.method === "PATCH") {
      if (patchStatus !== 200) return Response.json({ error: "invalid_repo", detail: "secret detail" }, { status: patchStatus });
      repos = body.repos;
    }
    return Response.json({ repos });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const route = () => import("@/app/api/ops/hub-repos/route");
const post = (body: unknown, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/ops/hub-repos`, { method: "POST", headers: { origin, "content-type": "application/json", "cf-access-jwt-assertion": "owner-jwt" }, body: JSON.stringify(body) });

describe("/api/ops/hub-repos", () => {
  it("GET returns the hub's list", async () => {
    const res = await (await route()).GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ repos: ["a/b"] });
    expect(calls[0].headers.get("CF-Access-Client-Id")).toBe("cid");
  });

  it("GET without a session is 401 with no hub call", async () => {
    h.user = null;
    expect((await (await route()).GET()).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it("the owner's POST sends the whole list with the repo appended, as the owner", async () => {
    const res = await (await route()).POST(post({ repo: " c/d " }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ repos: ["a/b", "c/d"] });
    const patch = calls.find((c) => c.method === "PATCH");
    expect(patch?.body).toEqual({ repos: ["a/b", "c/d"] });
    expect(patch?.headers.get("X-Owner-Access-Jwt")).toBe("owner-jwt");
  });

  it("a repo already on the list (any case) is not added twice", async () => {
    const res = await (await route()).POST(post({ repo: "A/B" }));
    expect(await res.json()).toEqual({ repos: ["a/b"] });
    expect(calls.filter((c) => c.method === "PATCH")).toHaveLength(0);
  });

  it("a non-owner's POST is 403 owner_only and sends no PATCH", async () => {
    h.user = user("guest");
    const res = await (await route()).POST(post({ repo: "c/d" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "owner_only" });
    expect(calls).toHaveLength(0);
  });

  it("a cross-origin POST is refused with no hub call", async () => {
    const res = await (await route()).POST(post({ repo: "c/d" }, "https://evil.example"));
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("a missing repo is 400 with no hub call", async () => {
    expect((await (await route()).POST(post({}))).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("a hub 422 passes through by name only", async () => {
    patchStatus = 422;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await (await route()).POST(post({ repo: "bad repo" }));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "invalid_repo" });
  });
});
