process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import type { RefDeletion } from "@ops-hub/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: async () => h.user,
  requireApiUser: async () => h.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));

import { POST } from "@/app/api/ops/branch-repairs/[id]/route";
import { getDb, migrate } from "@/lib/db";
import { loadBranchRepairs } from "@/lib/ops/branch-repairs";

const ORIGIN = "https://planner.example.com";
const ENV = { OPS_HUB_URL: "https://hub.test", OPS_HUB_ACCESS_CLIENT_ID: "cid", OPS_HUB_ACCESS_CLIENT_SECRET: "csecret", LOCAL_USER_EMAIL: "owner@x.test" };
const TIP = "a1".repeat(20), COMMIT = "b2".repeat(20), REF = "refs/tags/deleted/ops/old/2026-12-27";

let calls: { method: string; path: string; body: unknown }[];
beforeAll(() => {
  const db = getDb();
  migrate(db);
  for (const u of ["owner", "guest"]) db.prepare("INSERT INTO users(id,google_sub,email) VALUES(?,?,?)").run(u, `sub-${u}`, `${u}@x.test`);
});
beforeEach(() => {
  Object.assign(process.env, ENV);
  h.user = { id: "owner" };
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", path: new URL(String(u)).pathname, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return Response.json({ id: "d1", kind: "delete" });
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  for (const k of Object.keys(ENV)) delete process.env[k];
});

const post = (body: unknown, origin = ORIGIN) =>
  POST(new Request(`${ORIGIN}/api/ops/branch-repairs/d1`, { method: "POST", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({ id: "d1" }) });
const APPROVE = { ref: REF, tip: TIP, commit: COMMIT };

describe("approving a deletion", () => {
  it("one post is one approval of exactly the shown ref, object and commit", async () => {
    expect((await post(APPROVE)).status).toBe(200);
    expect(calls).toEqual([{ method: "POST", path: "/v1/branch-repairs/d1/approve", body: APPROVE }]);
  });

  it.each([
    ["a signed-in person who is not the owner", () => { h.user = { id: "guest" }; }, ORIGIN, 403],
    ["nobody signed in", () => { h.user = null; }, ORIGIN, 401],
    ["another site", () => {}, "https://evil.example", 403],
  ])("%s is refused with no hub call", async (_who, set, origin, status) => {
    set();
    expect((await post(APPROVE, origin)).status).toBe(status);
    expect(calls).toEqual([]);
  });

  it.each([
    [{ ref: REF, tip: TIP }], [{ tip: TIP, commit: COMMIT }], [{ ...APPROVE, commit: "main" }], [{ ...APPROVE, ref: "main" }], [{ ...APPROVE, ref: 1 }],
    [{ ...APPROVE, target: COMMIT }], [{ ...APPROVE, decline: true }],
  ])("body %j is a 400 with no hub call", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(calls).toEqual([]);
  });
});

it("loadBranchRepairs gives a job's deletions beside its repairs", async () => {
  const rows = [{ id: "d1", kind: "delete" } as RefDeletion, { id: "r1", kind: "move" }];
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(rows)));
  expect(await loadBranchRepairs("j1")).toEqual(rows);
});
