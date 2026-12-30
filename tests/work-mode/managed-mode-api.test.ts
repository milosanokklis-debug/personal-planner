process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET, PUT } from "@/app/api/ops/managed-mode/route";
import { dropManagedMode, loadDefaultMode } from "@/lib/ops/managed-mode";

const MODE = { default_mode: "classic", ready: false, done_jobs: 0, targets: {}, conditions: [] };
const URL_ = "https://planner.example.com/api/ops/managed-mode";
const at = (time: string) => vi.setSystemTime(new Date(`2026-12-28T${time}Z`));
const put = (body: unknown, headers: Record<string, string> = { origin: "https://planner.example.com" }) =>
  PUT(new Request(URL_, { method: "PUT", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
const get = (query = "") => GET(new Request(URL_ + query));
let calls: { method: string; path: string; body?: unknown }[];
let ownerJwt: string | null;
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
    calls.push({ method: init?.method ?? "GET", path: new URL(String(u)).pathname, ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) });
    ownerJwt = new Headers(init?.headers).get("x-owner-access-jwt");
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

describe("PUT /api/ops/managed-mode", () => {
  it("refuses another Origin, a signed-out request and a wrong body before the hub", async () => {
    expect((await put({ default_mode: "managed" }, { origin: "https://evil.example" })).status).toBe(403);
    s.user = null;
    expect((await put({ default_mode: "managed" })).status).toBe(401);
    s.user = { id: "u1" };
    for (const body of [{}, { default_mode: "auto" }, { default_mode: "managed", confirm_not_ready: "yes" }]) expect((await put(body)).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it("changes the default as the owner, sends the confirmation only when given, and drops the kept read", async () => {
    await get();
    answer = () => Response.json({ ...MODE, default_mode: "managed" });
    const res = await put({ default_mode: "managed", confirm_not_ready: true }, { origin: "https://planner.example.com", "cf-access-jwt-assertion": "owner.jwt" });
    expect([res.status, await res.json()]).toEqual([200, { managed: { ...MODE, default_mode: "managed" }, readAt: "2026-12-28T12:00:00.000Z" }]);
    expect(ownerJwt).toBe("owner.jwt");
    await put({ default_mode: "classic" });
    expect(calls.slice(1).map((c) => c.body)).toEqual([{ default_mode: "managed", confirm_not_ready: true }, { default_mode: "classic" }]);
    await get();
    expect(calls.at(-1)).toEqual({ method: "GET", path: "/v1/managed-mode" });
  });

  it("passes on a refusal in the hub's words, and drops the kept read then too", async () => {
    await get();
    answer = () => Response.json({ error: "not_ready", detail: "not every condition is met" }, { status: 409 });
    const early = await put({ default_mode: "managed" });
    expect([early.status, await early.json()]).toEqual([409, { error: "not_ready", detail: "not every condition is met" }]);
    answer = () => Response.json({ error: "forbidden", detail: "only the owner" }, { status: 403 });
    const other = await put({ default_mode: "classic" });
    expect([other.status, await other.json()]).toEqual([403, { error: "owner_only", detail: "only the owner" }]);
    answer = () => Response.json(MODE);
    await get();
    expect(calls).toHaveLength(4);
  });
});

describe("loadDefaultMode, for the New project form", () => {
  it("uses the kept read for a day, because only this site changes the default, and reads again after a change", async () => {
    expect(await loadDefaultMode()).toBe("classic");
    at("23:59:00");
    expect(await loadDefaultMode()).toBe("classic");
    expect(calls).toHaveLength(1);
    answer = () => Response.json({ ...MODE, default_mode: "managed" });
    await put({ default_mode: "managed", confirm_not_ready: true });
    expect(await loadDefaultMode()).toBe("managed");
  });

  it("is classic when the hub is down, too old or answers something else", async () => {
    for (const res of [() => Response.json({ error: "x" }, { status: 500 }), () => Response.json({ error: "not_found" }, { status: 404 }), () => Response.json({ ...MODE, default_mode: "other" })]) {
      dropManagedMode();
      answer = res;
      expect(await loadDefaultMode()).toBe("classic");
    }
  });
});
