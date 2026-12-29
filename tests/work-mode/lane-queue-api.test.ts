process.env.DATABASE_PATH = ":memory:";
process.env.APP_URL = "https://planner.example.com";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ user: null as null | { id: string } }));
vi.mock("@/lib/auth/session", () => ({
  requireApiUser: async () => s.user ?? Response.json({ error: "unauthorized" }, { status: 401 }),
}));
import { GET } from "@/app/api/ops/lanes/[lane]/queue/route";
import { clearKanban } from "@/lib/ops/kanban";

const QUEUE = { lane: "work", total: 0, jobs: [] };
let calls: string[];
let answer: () => Response;
const read = (lane = "work") => GET(new Request(`https://planner.example.com/api/ops/lanes/${lane}/queue`), { params: Promise.resolve({ lane }) });

beforeEach(() => {
  s.user = { id: "u1" };
  calls = [];
  answer = () => Response.json(QUEUE);
  vi.stubEnv("OPS_HUB_URL", "https://hub.test");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_ID", "cid");
  vi.stubEnv("OPS_HUB_ACCESS_CLIENT_SECRET", "csecret");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (u: string | URL) => {
    calls.push(new URL(String(u)).pathname);
    return answer();
  }));
  clearKanban();
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("GET /api/ops/lanes/:lane/queue", () => {
  it("answers 401 with no session and 404 for a lane that does not exist, before the hub", async () => {
    expect((await read("nope")).status).toBe(404);
    s.user = null;
    expect((await read()).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("answers the lane's queue, and reads the hub once for the tabs that ask within 30 s", async () => {
    const [a, b] = await Promise.all([read(), read()]);
    expect([await a.json(), await b.json()]).toEqual([QUEUE, QUEUE]);
    await read("hub");
    expect(calls).toEqual(["/v1/lanes/work/queue", "/v1/lanes/hub/queue"]);
  });

  it("a hub without the route is 503 old_hub, and a hub that fails keeps its error", async () => {
    answer = () => Response.json({ error: "not_found", detail: "" }, { status: 404 });
    const old = await read();
    expect([old.status, await old.json()]).toEqual([503, { error: "old_hub" }]);
    answer = () => Response.json({ error: "internal", detail: "" }, { status: 500 });
    const down = await read();
    expect([down.status, await down.json()]).toEqual([502, { error: "internal" }]);
  });
});
