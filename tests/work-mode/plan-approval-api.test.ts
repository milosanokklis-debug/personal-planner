process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { POST } from "@/app/api/ops/projects/[id]/start/route";

const ORIGIN = "https://planner.example.com";
const section = (key: string, position: number) => ({ key, position, title: key, summary: "", repo: "acme/api", related_repos: [], depends_on: [] });
const PLAN = {
  id: "P", state: "planning", mode: "managed", goal: "Ship it", doc: "Doc", doc_version: 3, sections: [section("a", 0), section("b", 1)],
  limits: null, limits_draft: { rules: { money: "allow", retry: "ask" }, notes: ["One"] },
};
const shown = (key: string) => ({ key, title: key, summary: "", repo: "acme/api", depends_on: [] });
const REVIEW = { goal: "Ship it", doc_version: 3, sections: [shown("a"), shown("b")], limits: null, limits_draft: { notes: ["One"], rules: { retry: "ask", money: "allow" } } };

let calls: { method: string; path: string; body: unknown; owner: string | null }[];
let project: Record<string, unknown>;
let started: () => Response;
const writes = () => calls.filter((c) => c.method !== "GET");
const start = (body: unknown, origin = ORIGIN) =>
  POST(new Request(`${ORIGIN}/api/ops/projects/P/start`, { method: "POST", headers: { origin, "content-type": "application/json", "Cf-Access-Jwt-Assertion": "owner-jwt" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "P" }) });

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  project = PLAN;
  started = () => Response.json({ ...project, state: "active" });
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, path: new URL(String(u)).pathname, body: init.body ? JSON.parse(String(init.body)) : undefined, owner: new Headers(init.headers).get("X-Owner-Access-Jwt") });
    return method === "GET" ? Response.json(project) : started();
  }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("POST /api/ops/projects/:id/start", () => {
  it("refuses a foreign origin and a signed-out visitor before the hub", async () => {
    expect((await start({ review: REVIEW }, "https://evil.test")).status).toBe(403);
    s.user = null;
    expect((await start({ review: REVIEW })).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("starts a managed project as the owner when the plan is the one that was shown", async () => {
    expect((await start({ review: REVIEW })).status).toBe(200);
    expect(writes()).toEqual([{ method: "POST", path: "/v1/projects/P/state", body: { state: "active" }, owner: "owner-jwt" }]);
  });

  it.each([
    ["the goal", { goal: "Another" }], ["the doc", { doc_version: 4 }], ["the sections", { sections: [section("a", 0)] }], ["a section's summary", { sections: [{ ...section("a", 0), summary: "Drop the old table" }, section("b", 1)] }], ["a section's repo", { sections: [section("a", 0), { ...section("b", 1), repo: "acme/web" }] }],
    ["the saved limits", { limits: { version: 1, rules: { money: "allow" }, notes: [] } }], ["the order of the sections", { sections: [section("a", 1), section("b", 0)] }],
    ["a limit", { limits_draft: { rules: { money: "allow" }, notes: ["One"] } }], ["a note", { limits_draft: { ...PLAN.limits_draft, notes: ["Two"] } }], ["the draft", { limits_draft: null }],
  ])("answers 409 and starts nothing when %s changed", async (_what, change) => {
    project = { ...PLAN, ...change };
    const res = await start({ review: REVIEW });
    expect([res.status, (await res.json()).error]).toEqual([409, "plan_changed"]);
    expect(writes()).toEqual([]);
  });

  it("does not start a managed project without a review", async () => {
    for (const body of [{}, { review: null }, { review: "x" }, { review: { goal: "Ship it" } }]) expect((await start(body)).status).toBe(409);
    expect(writes()).toEqual([]);
  });

  it("starts a classic project without a review, as before", async () => {
    project = { ...PLAN, mode: "classic" };
    expect((await start({})).status).toBe(200);
    project = { ...PLAN, mode: undefined };
    expect((await start({})).status).toBe(200);
    expect(writes().map((c) => c.body)).toEqual([{ state: "active" }, { state: "active" }]);
  });

  it("answers a refusal in the hub's words", async () => {
    started = () => Response.json({ error: "forbidden", detail: "this start approves the project's limits, which only the owner does" }, { status: 403 });
    const res = await start({ review: REVIEW });
    expect([res.status, await res.json()]).toEqual([403, { error: "owner_only", detail: "this start approves the project's limits, which only the owner does" }]);
  });
});
