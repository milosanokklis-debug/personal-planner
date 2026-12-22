process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string | null; picture: string | null } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { hubError } from "@/components/work-mode/bits";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret" };
const CONSOLE = { lane: "concierge", state: "running", session_id: "s1", last_seq: 9, pending: { owner: false, events: 0 }, turn: null };
const MSG = { seq: 9, lane: "concierge", role: "console", kind: "text", body: { text: "hi" }, created_at: "2026-12-21T00:00:00Z" };

type Call = { method: string; path: string; search: string; body: unknown; headers: Headers };
let calls: Call[] = [];
let refuse: { status: number; error: string } | null = null;

beforeEach(() => {
  h.user = { id: "u1", email: "owner@x.test", name: null, picture: null };
  Object.assign(process.env, ENV);
  calls = [];
  refuse = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string, init?: RequestInit) => {
    const url = new URL(u);
    calls.push({ method: init?.method ?? "GET", path: url.pathname, search: url.search, body: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) });
    if (refuse) return Response.json({ error: refuse.error, detail: "" }, { status: refuse.status });
    if (url.pathname === "/v1/consoles/concierge") return Response.json(CONSOLE);
    if (init?.method === "POST") return Response.json({ ...MSG, seq: 10, role: "owner" }, { status: 201 });
    return Response.json([MSG]);
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const messages = () => import("@/app/api/ops/concierge/messages/route");
const consoleRoute = () => import("@/app/api/ops/concierge/console/route");
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/ops/concierge/messages`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const get = (q = "") => new Request(`${ORIGIN}/api/ops/concierge/console${q}`);

describe("POST /api/ops/concierge/messages", () => {
  it("posts the text to the concierge console with the owner's own Access JWT", async () => {
    const res = await (await messages()).POST(post({ text: "  approve the build in work  " }, { "cf-access-jwt-assertion": "owner.jwt" }));
    expect(res.status).toBe(201);
    expect((await res.json()).seq).toBe(10);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: "POST", path: "/v1/consoles/concierge/messages", body: { text: "approve the build in work" } });
    expect(calls[0].headers.get("X-Owner-Access-Jwt")).toBe("owner.jwt");
  });

  it("refuses another origin, no session and an empty or oversized text before any hub call", async () => {
    const { POST } = await messages();
    expect((await POST(post({ text: "hi" }, { origin: "https://evil.test" }))).status).toBe(403);
    for (const text of ["  ", 5, undefined, "x".repeat(20_001)]) expect((await POST(post({ text }))).status).toBe(400);
    h.user = null;
    expect((await POST(post({ text: "hi" }))).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("a hub that did not verify the owner says so, in words the owner can act on", async () => {
    refuse = { status: 403, error: "not_owner" };
    const res = await (await messages()).POST(post({ text: "hi" }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "not_owner" });
    expect(hubError("not_owner", 403)).toMatch(/owner/);
    refuse = { status: 403, error: "forbidden" };
    expect((await (await messages()).POST(post({ text: "hi" }))).status).toBe(503);
  });
});

describe("GET /api/ops/concierge/console", () => {
  it("returns the console and its messages after a seq", async () => {
    const res = await (await consoleRoute()).GET(get("?after=5"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ console: CONSOLE, messages: [MSG] });
    expect(calls.map((c) => c.path + c.search).sort()).toEqual(["/v1/consoles/concierge", "/v1/consoles/concierge/messages?after=5"]);
  });

  it("a bad after is 400 and no session is 401, with no hub call", async () => {
    const { GET } = await consoleRoute();
    expect((await GET(get("?after=x"))).status).toBe(400);
    h.user = null;
    expect((await GET(get())).status).toBe(401);
    expect(calls).toEqual([]);
  });
});
