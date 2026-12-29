process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET } from "@/app/api/ops/managed-mode/route";
import { dropManagedMode } from "@/lib/ops/managed-mode";

const MODE = { default_mode: "classic", ready: false, done_jobs: 0, targets: {}, conditions: [] };
const URL_ = "https://planner.example.com/api/ops/managed-mode";
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-28T${time}Z`));
const get = (query = "") => GET(new Request(URL_ + query));
let calls: { method: string; path: string }[];
let answer: () => Response;

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  answer = () => Response.json(MODE);
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  at("12:00:00");
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", path: new URL(String(u)).pathname });
    return answer();
  }));
  dropManagedMode();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /api/ops/managed-mode", () => {
  it("answers 401 with no session and does not call the hub", async () => {
    s.user = null;
    expect((await get()).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("keeps one hub read for 10 minutes, for every tab, with the time of that read", async () => {
    expect(await (await get()).json()).toEqual({ managed: MODE, readAt: "2026-12-28T12:00:00.000Z" });
    at("12:09:59");
    expect(await (await get()).json()).toEqual({ managed: MODE, readAt: "2026-12-28T12:00:00.000Z" });
    expect(calls).toEqual([{ method: "GET", path: "/v1/managed-mode" }]);
    at("12:10:00");
    await get();
    expect(calls).toHaveLength(2);
  });

  it("reads again on Refresh, but at most once a minute", async () => {
    await get();
    at("12:00:59");
    await get("?refresh=1");
    expect(calls).toHaveLength(1);
    at("12:01:00");
    expect(await (await get("?refresh=1")).json()).toMatchObject({ readAt: "2026-12-28T12:01:00.000Z" });
    await get("?refresh=1");
    expect(calls).toHaveLength(2);
  });

  it("says when the hub is too old, hides the hub's detail, and does not keep a failed read", async () => {
    answer = () => Response.json({ error: "not_found", detail: "" }, { status: 404 });
    const old = await get();
    expect([old.status, await old.json()]).toEqual([503, { error: "old_hub" }]);
    answer = () => Response.json({ error: "internal", detail: "secret detail" }, { status: 500 });
    const failed = await get();
    expect(failed.status).toBe(502);
    expect(await failed.text()).not.toContain("secret detail");
    answer = () => Response.json(MODE);
    expect((await get()).status).toBe(200);
  });
});
