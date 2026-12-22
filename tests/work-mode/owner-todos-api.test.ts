process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todo } from "../fixtures/checks";

const auth = vi.hoisted(() => ({ user: null as unknown }));
vi.mock("@/lib/auth/session", () => ({ requireApiUser: async () => auth.user ?? Response.json({ error: "unauthorized" }, { status: 401 }) }));
import { GET as GET_CHECK } from "@/app/api/ops/console/jobs/[id]/check/route";
import { POST as dismiss } from "@/app/api/ops/owner-todos/[id]/dismiss/route";
import { POST as done } from "@/app/api/ops/owner-todos/[id]/done/route";
import { ACCESS_HEADER } from "@/lib/auth/access";
import { clearLaneMarks, laneMarks } from "@/lib/ops/checks";

const ORIGIN = "https://planner.example.com";
type Call = { method: string; path: string; jwt: string | null };
let calls: Call[];
let status: number;
let open: number;

beforeEach(() => {
  auth.user = { id: "owner" };
  calls = [];
  status = 200;
  open = 2;
  clearLaneMarks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    const path = new URL(String(u)).pathname;
    calls.push({ method: init?.method ?? "GET", path, jwt: new Headers(init?.headers).get("X-Owner-Access-Jwt") });
    if (path === "/v1/checks") return Response.json({ checks: [] });
    if (path === "/v1/owner-todos") return Response.json({ todos: Array.from({ length: open }, (_, i) => todo(`t${i}`, "a")) });
    if (path === "/v1/jobs/a/check") return Response.json({ job_id: "a", checked: false, current: null, history: [], fixes: [], todos: [todo("t1", "a"), todo("t2", "a", { state: "done" })] });
    if (status !== 200) return Response.json({ error: "conflict", detail: "secret detail" }, { status });
    return Response.json(todo("t1", "a", { state: path.endsWith("/done") ? "done" : "dismissed", closed_by: "person:owner@x.test", closed_at: "2026-12-18T17:00:00.000Z" }));
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const send = (route: typeof done, path: string, headers: Record<string, string> = { origin: ORIGIN }) =>
  route(new Request(`${ORIGIN}/api/ops/owner-todos/t1/${path}`, { method: "POST", headers: { ...headers, [ACCESS_HEADER]: "owner-jwt" } }), { params: Promise.resolve({ id: "t1" }) });

describe.each([["done", done, "done"], ["dismiss", dismiss, "dismissed"]] as const)("POST /api/ops/owner-todos/:id/%s", (path, route, state) => {
  it("closes the to-do on the hub as the signed-in person", async () => {
    const res = await send(route, path);
    expect([res.status, await res.json()]).toEqual([200, { state, closedAt: "2026-12-18T17:00:00.000Z" }]);
    expect(calls).toEqual([{ method: "POST", path: `/v1/owner-todos/t1/${path}`, jwt: "owner-jwt" }]);
  });

  it("refuses another origin, none at all, and no session, without a hub call", async () => {
    expect((await send(route, path, { origin: "https://evil.test" })).status).toBe(403);
    expect((await send(route, path, {})).status).toBe(403);
    auth.user = null;
    expect((await send(route, path)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("passes on that it was closed already, without the hub's detail", async () => {
    status = 409;
    const res = await send(route, path);
    expect(res.status).toBe(409);
    expect(await res.text()).not.toContain("secret detail");
  });

  it("the next page reads the open count again", async () => {
    expect((await laneMarks("work")).openTodos).toBe(2);
    await send(route, path);
    open = 1;
    expect((await laneMarks("work")).openTodos).toBe(1);
  });
});

it("a job's check lists only the steps still open", async () => {
  const res = await GET_CHECK(new Request(`${ORIGIN}/x`), { params: Promise.resolve({ id: "a" }) });
  expect((await res.json()).todos).toEqual([{ id: "t1", title: "Step t1" }]);
});
