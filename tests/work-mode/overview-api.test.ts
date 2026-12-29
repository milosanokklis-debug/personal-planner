process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET } from "@/app/api/ops/overview/route";
import { clearKanban, loadKanban } from "@/lib/ops/kanban";

const LIST = [{ id: "proj-2", lane: "work", kind: "project", name: "Billing", mode: "managed", goal: null, state: "active", progress: { open: 1, running: 0, done: 0, total: 1 }, needs_owner: { questions: 0, helpmee: 0, approvals: 0, items: [] }, pm: null }];
let calls: string[];
let answer: () => Response;

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  answer = () => Response.json(LIST);
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-28T12:00:00Z") });
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    const path = new URL(String(u)).pathname;
    calls.push(path);
    return path === "/v1/boards" ? answer() : Response.json({ board: LIST[0], jobs: {} });
  }));
  clearKanban();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /api/ops/overview", () => {
  it("answers 401 with no session and does not call the hub", async () => {
    s.user = null;
    expect((await GET()).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("answers every board and when they were read", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ boards: LIST, readAt: "2026-12-28T12:00:00.000Z" });
  });

  it("shares its 30 s read of the boards with the Kanban page", async () => {
    await loadKanban("proj-2");
    await GET();
    expect(calls.filter((p) => p === "/v1/boards")).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-28T12:00:30Z"));
    await GET();
    expect(calls.filter((p) => p === "/v1/boards")).toHaveLength(2);
  });

  it("says when the hub is too old, and that the hub failed", async () => {
    answer = () => Response.json({ error: "not_found", detail: "" }, { status: 404 });
    const old = await GET();
    expect([old.status, await old.json()]).toEqual([503, { error: "old_hub" }]);
    answer = () => Response.json({ error: "internal", detail: "secret detail" }, { status: 500 });
    const failed = await GET();
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret detail");
  });
});
